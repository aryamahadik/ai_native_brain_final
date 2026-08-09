"""@Vernais in Wire — the orchestrator. Mention → ack → agent loop → streamed answer → memory.

THE SHAPE, AND WHY IT IS A DAEMON THREAD AND NOT A SUBPROCESS
`realtime.publish` broadcasts through a module-global event loop and an in-process connection Manager,
so it works ONLY from inside the uvicorn process that owns the WebSocket. A subprocess — the pattern
`deep_investigate` / `investigate_all` / `kg_worker` all use — physically cannot push a frame into a
channel. So the agent runs in-process on a daemon thread and RPCs out to the resident kg_worker for the
heavy KG reads, exactly as `agentloop/tools_kg.py` already does. This one fact is also why
`deep_investigate` is not in the tool belt: its progress could never reach the channel.

CONTEXTVARS DO NOT PROPAGATE INTO A THREAD.
`store._active_db()` reads the `auth.context` contextvar; a bare thread inherits nothing and would
resolve the GLOBAL `atmos` database — a cross-tenant read. The proven recipe (used by the act poller and
documented on the meeting-finalise thread) is: snapshot db/kg/workspace/user on the REQUEST thread, then
`set_active(...)` at the top of the worker and `reset_active()` in a `finally`. That is what `_run` does.

STATE LIVES IN THE MESSAGE ROW, NOT IN AN EVENT.
`_publish` is fire-and-forget and a full connection queue silently kills the socket, so a websocket
frame is never a delivery guarantee. Every phase of a run is therefore persisted onto the agent's own
message (`agent_status`, `agent_steps`, content) and broadcast as a `message_update`. A client that
reloads, reconnects, or joins from a second device sees the true state because it re-reads the row.

Flags: LC_AGENT_ENABLED (master, default 1) · LC_AGENT_LOOP (run the model at all, default 1) ·
LC_AGENT_TOOLS (opt-in agent/tool mode; normal chat is the default) · LC_AGENT_MAX_SEC / _MAX_TURNS ·
LC_AGENT_AUTHZ (asker-permission enforcement, default 1).
"""
from __future__ import annotations

import json
import os
import re
import threading
import time

from . import agent_identity as ident
from . import agent_context, store

try:
    from auth import context as actx
except Exception:                                             # noqa: BLE001
    actx = None

# ── budgets ───────────────────────────────────────────────────────────────────
# NESTING IS ASSERTED, NOT ASSUMED. This codebase has FIVE documented instances of an inner cap that
# could not fit inside its outer cap, every one of which failed silently — by discarding finished work or
# by producing a plausible zero. So: the loop's wall clock must leave room for the final DB write, and
# the per-model HTTP timeout must fit inside the loop's clock or one slow model eats the whole budget.
MAX_SEC = float(os.environ.get("LC_AGENT_MAX_SEC", "150"))
MAX_TURNS = int(os.environ.get("LC_AGENT_MAX_TURNS", "8"))
FINAL_WRITE_RESERVE = 15.0
LOOP_MAX_SEC = max(30.0, MAX_SEC - FINAL_WRITE_RESERVE)
# THE WATCHDOG FIRES ON SILENCE, NOT ON ELAPSED TIME — and that distinction is measured, not stylistic.
# Healthy runs on this workspace: median 11.3s, but one legitimately took 191s and finished correctly.
# A flat MAX_SEC deadline would have thrown that answer away, which is the "never discard an in-flight
# answer" mistake this codebase already has a post-mortem about. What actually went wrong is different
# and has a different signature: a run BLOCKED in a tool emits nothing at all — no step, no content, no
# reasoning — for as long as it is stuck. So liveness is the test. A run that is still producing events
# is working and is left alone; a run that has gone silent is not coming back.
# ⚠ STALL_SEC IS DERIVED, NOT HAND-TUNED — and the first version of this fix got it wrong in exactly
# the way this whole section is about. It was set to 75s "so it trips before the 90s worker boot",
# which put it BELOW a single tool's own `_RPC_TIMEOUT` (120s): the watchdog would kill a tool that was
# still inside the budget the tool layer had granted it. That is the same nested-budget defect the
# codebase has documented seven times — an inner cap that cannot fit inside its outer one — committed
# by the fix for it. Measured on a swapping machine: a perfectly healthy `kg_sample` blocked 76s and
# was cut off.
#
# The floor is therefore computed from the budgets that actually bound a tool call
# (`_resolve_budgets`): worker boot + RPC + margin. Below that we could kill live work; above it,
# silence genuinely means nothing is coming. An operator may RAISE it; an attempt to lower it past the
# floor is refused loudly rather than honoured silently.
STALL_SEC = float(os.environ.get("LC_AGENT_STALL_SEC", "0") or 0) or 225.0
# The absolute backstop, for the sawtooth case: a run whose tool calls each block for their full budget
# emits one event per block, so it never looks stalled, yet it is going nowhere useful. Termination
# must be guaranteed regardless.
HARD_MAX_SEC = float(os.environ.get("LC_AGENT_HARD_MAX_SEC", "0") or 0) or 600.0
STEP_COALESCE_SEC = float(os.environ.get("LC_AGENT_STEP_COALESCE_SEC", "0.6"))
MAX_STEPS_SHOWN = int(os.environ.get("LC_AGENT_MAX_STEPS", "24"))

# Capture is a user-facing action, not a general topic classifier.  The compact trigger only moves an
# explicit request into the proposal workflow; it never chooses a target or writes an initiative.  Both
# of those remain visible, human-confirmed choices on the card.
_INITIATIVE_CAPTURE_RX = re.compile(
    r"\b(?:initiative|initiatives)\b.*\b(?:attac+h\w*|add|link|file|capture|create|make|start|track|put|send)\b"
    r"|\b(?:attac+h\w*|add|link|file|capture|create|make|start|track|put|send)\b.*\b(?:initiative|initiatives)\b",
    re.IGNORECASE,
)


def _initiative_capture_requested(text):
    """Whether a @Vernais mention explicitly asks to create/attach an initiative proposal."""
    return bool(_INITIATIVE_CAPTURE_RX.search((text or "").strip()))


def _strip_tool_call_payloads(text):
    """Remove complete bare tool-call JSON objects before a Wire reply is persisted.

    Agentloop normally salvages these calls, but Wire owns the final display boundary: a hot-reloaded
    loop or fallback provider must never show ``{\"tool\": ..., \"args\": ...}`` to teammates. Ordinary
    JSON explanations survive because only objects with both a call name and arguments are removed.
    """
    source = text or ""
    dec, pos, keep, removed = json.JSONDecoder(), 0, [], False
    while pos < len(source):
        start = source.find("{", pos)
        if start < 0:
            keep.append(source[pos:])
            break
        keep.append(source[pos:start])
        try:
            obj, end = dec.raw_decode(source, start)
        except Exception:
            keep.append("{")
            pos = start + 1
            continue
        is_call = (isinstance(obj, dict)
                   and bool(obj.get("tool") or obj.get("name") or obj.get("function"))
                   and any(k in obj for k in ("args", "arguments", "input", "parameters")))
        if is_call:
            removed = True
        else:
            keep.append(source[start:end])
        pos = end
    return "".join(keep).strip(), removed


def _tool_mode_enabled() -> bool:
    """Whether a Wire mention may enter the multi-tool agent loop.

    The default is deliberately plain chat: @Vernais in a team conversation should answer a greeting,
    summary, or date-scoped question from the supplied message window.  That path shares AI Chat's
    proven provider fallback chain and never exposes tool schemas, eliminating an entire class of
    tool-loop/provider failures for an ordinary mention.  Tools remain an explicit deployment opt-in
    while their interaction model in shared channels is developed further.
    """
    return os.environ.get("LC_AGENT_TOOLS", "0").strip().lower() in ("1", "true", "yes", "on")


def _check_budget_nesting():
    """Warn loudly at import if an operator override inverts the nesting."""
    try:
        from webtool import config as wcfg
        model_to = float(getattr(wcfg, "MODEL_TIMEOUT", 120))
    except Exception:                                         # noqa: BLE001
        model_to = 120.0
    if LOOP_MAX_SEC >= MAX_SEC:
        print(f"[lc-agent] ⚠ BUDGET NESTING INVERTED: loop {LOOP_MAX_SEC}s >= outer {MAX_SEC}s — the "
              f"final write has no runway and a finished answer can be discarded.")
    if model_to > LOOP_MAX_SEC:
        print(f"[lc-agent] ⚠ MODEL_TIMEOUT ({model_to}s) exceeds the loop budget ({LOOP_MAX_SEC}s) — a "
              f"single slow model turn can consume the entire run. Lower one of them.")


_check_budget_nesting()

_tool_budget_checked = False


def _resolve_budgets():
    """Raise STALL_SEC to the floor the TOOL budgets imply, and say so if an override sat below it.

    When the KG belt is OFF (default), there is no cold worker — silence floor is a short model hang,
    not boot+RPC. When KG is on, the floor is `AGENT_KG_WORKER_BOOT_SEC + _RPC_TIMEOUT + margin`.
    """
    global STALL_SEC, HARD_MAX_SEC
    if not _kg_tools_enabled():
        # Chat-summary belt: model + optional web. No kg_worker boot.
        floor = float(os.environ.get("LC_AGENT_STALL_FLOOR_NO_KG", "90") or 90)
        if STALL_SEC < floor:
            print(f"[lc-agent] ⚠ LC_AGENT_STALL_SEC ({STALL_SEC:.0f}s) is BELOW the no-KG floor "
                  f"({floor:.0f}s) — raising it so a short model hang is not killed early.",
                  flush=True)
            STALL_SEC = floor
        elif STALL_SEC > floor and not (os.environ.get("LC_AGENT_STALL_SEC") or "").strip():
            # Default was sized for KG (225); shrink for the conversation-only path.
            STALL_SEC = floor
        if HARD_MAX_SEC <= STALL_SEC:
            HARD_MAX_SEC = max(STALL_SEC * 2.0, float(MAX_SEC) + 30.0)
        return
    try:
        import server
        boot = float(getattr(server, "AGENT_KG_WORKER_BOOT_SEC", 90.0))
    except Exception:                                         # noqa: BLE001
        return
    try:
        from agentloop import tools_kg as _tkg
        rpc = float(getattr(_tkg, "_RPC_TIMEOUT", 120))
    except Exception:                                         # noqa: BLE001
        rpc = 120.0
    floor = boot + rpc + 15.0
    if STALL_SEC < floor:
        print(f"[lc-agent] ⚠ LC_AGENT_STALL_SEC ({STALL_SEC:.0f}s) is BELOW the floor the tool budgets "
              f"imply ({floor:.0f}s = worker boot {boot:.0f} + RPC {rpc:.0f} + 15) — the watchdog would "
              f"kill a tool that is still inside its own budget. Raising it to {floor:.0f}s.",
              flush=True)
        STALL_SEC = floor
    if HARD_MAX_SEC <= STALL_SEC:
        HARD_MAX_SEC = STALL_SEC * 2.0        # the backstop must sit OUTSIDE the stall window


def _check_tool_budget_nesting():
    """Warn when a cold KG tool cannot fit inside the run budget. No-op when KG tools are off."""
    global _tool_budget_checked
    if _tool_budget_checked:
        return
    _tool_budget_checked = True
    if not _kg_tools_enabled():
        return
    try:
        import server
        boot = float(getattr(server, "AGENT_KG_WORKER_BOOT_SEC", 90.0))
    except Exception:                                         # noqa: BLE001
        return
    try:
        from agentloop import tools_kg as _tkg
        rpc = float(getattr(_tkg, "_RPC_TIMEOUT", 120))
    except Exception:                                         # noqa: BLE001
        rpc = 120.0
    worst = boot + rpc
    if worst > LOOP_MAX_SEC:
        print(f"[lc-agent] ⚠ TOOL BUDGET EXCEEDS THE RUN: one cold KG tool can block "
              f"{worst:.0f}s (worker boot {boot:.0f}s + RPC {rpc:.0f}s) but the loop budget is "
              f"{LOOP_MAX_SEC:.0f}s and the whole run is {MAX_SEC:.0f}s. The loop cannot interrupt a "
              f"blocking tool, so the watchdog will resolve the message instead of the agent answering "
              f"it. Warm the worker (see prewarm_kg_worker) or raise LC_AGENT_MAX_SEC.", flush=True)

# The CURRENT turn's scope, for the two Wire tools. A ContextVar so concurrent runs on different
# threads cannot read each other's scope (a plain module global is what made `_AGENT_TURN` leak).
try:
    from contextvars import ContextVar
    _TURN = ContextVar("lc_agent_turn", default=None)
except Exception:                                             # noqa: BLE001
    _TURN = None

_bound = False
_publish_fn = None


def bind(publish_fn):
    """Install the livechat broadcaster (api_routes owns it) and wire the Wire tools."""
    global _bound, _publish_fn
    _publish_fn = publish_fn
    if _bound:
        return
    try:
        import agentloop.tools_lc as _tlc
        _tlc.bind(lambda: (_TURN.get() if _TURN else None))
        _bound = True
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] tool bind failed: {type(e).__name__}: {e}")


def _publish(recips, payload):
    try:
        if _publish_fn:
            _publish_fn(recips, payload)
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] publish failed: {type(e).__name__}: {e}")


# ── tool belt ─────────────────────────────────────────────────────────────────
def _kg_tools_enabled() -> bool:
    """KG tools are OPT-IN on Wire. Default OFF — chat-summary must not cold-boot the kg_worker.

    The previous default belt was ~16 KG tools. A cold worker boot was measured at >> the run budget
    (90s poll + 120s RPC vs 150s run), so a plain `@Vernais hi` hung until the watchdog/RuntimeError
    path. Opt in with LC_AGENT_KG=1 when the asker needs workspace data tools from Wire.
    """
    return os.environ.get("LC_AGENT_KG", "0").strip().lower() in ("1", "true", "yes", "on")


def _tool_names():
    """The Wire belt: READ-ONLY, conversation-first by default.

    Default = channel tools only (lc_read_thread / lc_search_channel / propose_initiatives + optional
    web + memory_search). KG tools only when LC_AGENT_KG=1.

    Excluded on purpose, each for a concrete reason:
      deep_investigate  — spawns a subprocess whose progress cannot reach a channel, and its 900s
                          ceiling is not a chat interaction.
      show_widget / ask_user_input — pure event emitters; Wire has no renderer for them.
      conversation_search / recent_chats — AI-CHAT tables; would surface private chat into a room.
      write_artifact / read_artifact / investigation_read / web_scrape_* / code tools — chat-lane only.
      memory_write — bypasses the identity-assertion guard.
    """
    import agentloop
    reg = agentloop.registry
    names = ["lc_read_thread", "lc_search_channel", "propose_initiatives", "memory_search"]
    if _kg_tools_enabled():
        names = [
            "graph_search", "kg_sample", "kg_count", "kg_breakdown", "kg_classify", "field_index",
            "distinct_field_values", "kg_search_records", "kg_multi_search", "data_lookup",
            "kg_who_is", "search_docs", "read_doc", "platform_lookup",
            "search_integration_registry",
        ] + names
    try:
        import webtool
        if webtool.web_enabled():
            names += ["web_search", "read_page"]
    except Exception:                                         # noqa: BLE001
        pass
    return [n for n in names if reg.has(n)]


# ── permissions ───────────────────────────────────────────────────────────────
def _asker_can_use(asker_id, workspace_id):
    """Gate the run on the ASKER's own entitlements, before any model call.

    Runs FIRST, because a permission refusal delivered after eight seconds of "Thinking…" reads as a
    crash. Fails CLOSED on an unexpected error: no permission answer means no run.

    `data.view` is required ONLY when the KG belt is on — chat-summary answers from the channel
    transcript and must not refuse a member who can chat but cannot view the graph.
    """
    if os.environ.get("LC_AGENT_AUTHZ", "1") != "1":
        return True, ""
    try:
        from iam import authz
        perms = authz.effective_for_member(asker_id, workspace_id) or set()
        if "chat.use" not in perms:
            return False, ("AI features aren't enabled on your seat, so I can't answer here. An admin "
                           "can change that in Settings → Members.")
        if _kg_tools_enabled() and "data.view" not in perms:
            return False, ("You don't have data access in this workspace, so I can't look anything up "
                           "for you.")
        return True, ""
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] authz check failed (failing closed): {type(e).__name__}: {e}")
        return False, "I couldn't verify your access just now, so I've stopped rather than guess."


# ── outbound-link neutralisation ──────────────────────────────────────────────
# The cheapest control that breaks the exfiltration leg of the trifecta. Both the Slack AI incident and
# EchoLeak exfiltrated through a RENDERED link the model was steered into emitting. An agent-authored
# URL to an arbitrary host has no legitimate use in a workspace answer, so it is defanged rather than
# emitted; the text stays readable so nothing is silently swallowed.
_URL_RX = re.compile(r"\bhttps?://([A-Za-z0-9.\-]+)(/[^\s)\]]*)?", re.IGNORECASE)
_ALLOW_HOSTS = tuple(h.strip().lower() for h in os.environ.get(
    "LC_AGENT_URL_ALLOW", "atmosphor.com,vernais.com,app.vernais.com,localhost").split(",") if h.strip())


def _neutralize_links(text):
    def _sub(m):
        host = (m.group(1) or "").lower()
        if any(host == a or host.endswith("." + a) for a in _ALLOW_HOSTS):
            return m.group(0)
        return f"`{m.group(0)}`"        # inert code span — visible, not clickable, not auto-fetched
    return _URL_RX.sub(_sub, text or "")


# ── the dispatcher ────────────────────────────────────────────────────────────
def maybe_dispatch(msg, req, *, scope, parent_id, recips, db, kg_db, workspace_id, asker, channel_name):
    """Called from `lc_send` AFTER the human's message is on every screen. Returns True if dispatched.

    Every guard here is a separate, independent reason not to run, and they are all cheap:
    """
    if not ident.enabled():
        return False
    content = (req.content or "") if req else ""
    # 1. E2EE — the server holds ciphertext only; there is nothing to read and nothing to answer.
    if getattr(req, "e2ee", False):
        return False
    if not content.strip():
        return False
    # 2. @everyone must NEVER summon the agent. It expands to every recipient, so without this an
    #    @everyone in a busy workspace fires an LLM run on someone else's behalf.
    if getattr(req, "mention_everyone", False) and not ident.mentions_agent(content, None):
        return False
    # 3. Was the agent actually addressed? (id path OR hand-typed handle — see mentions_agent.)
    if not ident.mentions_agent(content, getattr(req, "mentions", None)):
        return False
    # 4. THE AGENT NEVER REPLIES TO ITSELF. First of three independent loop guards.
    author_id = str((msg or {}).get("author_id") or "")
    agent_uid = ident.agent_user_id()
    if not agent_uid or author_id == str(agent_uid):
        return False

    # 5. One run per source message (reconnect refetch / double mention).
    run = store.claim_agent_run((msg or {}).get("id"), scope, parent_id,
                                (msg or {}).get("thread_id") or "", (asker or {}).get("id"), target=db)
    if not run:
        return False

    threading.Thread(
        target=_run, daemon=True,
        kwargs=dict(run=run, request=ident.strip_mention(content) or content,
                    scope=scope, parent_id=parent_id,
                    thread_id=(msg or {}).get("thread_id") or "",
                    source_message_id=(msg or {}).get("id"),
                    recips=recips, db=db, kg_db=kg_db, workspace_id=workspace_id,
                    asker=dict(asker or {}), channel_name=channel_name),
    ).start()
    return True


# ── the run ───────────────────────────────────────────────────────────────────
def _run(*, run, request, scope, parent_id, thread_id, source_message_id, recips, db, kg_db,
         workspace_id, asker, channel_name):
    t0 = time.time()
    started = False
    if actx:
        # The whole reason this is passed explicitly: a daemon thread inherits NO contextvars, so without
        # this every read below would hit the global `atmos` DB instead of this workspace's.
        actx.set_active(db, kg_db, workspace_id, user=asker)
        started = True
    # ONE dict, shared by the ContextVar and every local read. It MUST be the same object: the Wire
    # tools mutate it (propose_initiatives stashes its card on it), and building a second dict later
    # meant the tool wrote to one and the reply-writer read the other — a card that was correctly
    # built and then silently dropped.
    turn = {"scope": scope, "parent_id": parent_id, "thread_id": thread_id,
            "asker_id": (asker or {}).get("id"), "asker": dict(asker or {}),
            "db": db, "source_message_id": source_message_id}
    token = _TURN.set(turn) if _TURN else None
    author = ident.agent_author()
    placeholder = None
    steps, shown, last_push = [], [], 0.0
    stopped = False

    # ── THE FINALISE SEAL + THE WATCHDOG ──────────────────────────────────────
    # WHY THIS EXISTS: `agentloop.run` checks its wall clock BETWEEN turns only, so a tool call that
    # blocks cannot be interrupted by `max_sec` — and the KG tools, which are 16 of this belt's 19, can
    # block far longer than this whole run is allowed to take (a cold `_kg_worker_url` polls for
    # AGENT_KG_WORKER_BOOT_SEC, then each RPC waits _RPC_TIMEOUT). When that happened NOTHING ever
    # finished the message: the placeholder sat at "_Looking into that…_" with agent_status='thinking'
    # and the run row stayed 'running', forever, with no error anywhere. Measured: >10 minutes on a cold
    # worker, and unbounded in principle.
    #
    # So the deadline is enforced OUT HERE, where it cannot be swallowed by a blocking callee: a
    # watchdog thread resolves the message honestly if the run overruns. It is a real thread and not a
    # flag the loop polls, precisely because the loop is the thing that is stuck.
    #
    # The SEAL is the other half and is not optional. The overrunning run is NOT killable (a daemon
    # thread cannot be interrupted, and abandoning a generator does not stop the thread behind it —
    # the same fact that produced the double "Investigation complete" card), so it will eventually
    # finish and try to post its own answer AFTER the watchdog already spoke. Exactly one writer may
    # deliver this run's verdict; the loser writes nothing.
    _seal = threading.Lock()
    _sealed = []
    _settled = threading.Event()
    _alive = [time.time()]        # last sign of life from the loop — ANY event counts

    def _claim():
        """True for exactly ONE caller, ever. Everyone else must stay silent."""
        with _seal:
            if _sealed:
                return False
            _sealed.append(True)
            return True

    def _watchdog(mid):
        """Resolve the message when the run goes SILENT (or blows the absolute backstop).

        Never touches contextvars — every write it makes takes an explicit `target=db`, because a fresh
        thread inherits nothing (the same reason `_run` itself is handed db/kg_db/workspace_id).
        """
        while not _settled.wait(5.0):
            now = time.time()
            silent, total = now - _alive[0], now - t0
            if silent < STALL_SEC and total < HARD_MAX_SEC:
                continue                                      # still working — leave it alone
            if not _claim():
                return
            why = (f"silent for {silent:.0f}s" if silent >= STALL_SEC
                   else f"ran {total:.0f}s (hard cap {HARD_MAX_SEC:.0f}s)")
            try:
                print(f"[lc-agent] run {run['id'][:12]} {why} — resolving the message; the loop is "
                      f"blocked in a tool and cannot be interrupted", flush=True)
                _finish(mid,
                        "_That's taking longer than I can wait for, so I've stopped. If this is the "
                        "first question since a restart my data workspace may still be warming up — "
                        "try again in a minute._",
                        recips, scope, parent_id, db=db, status="error", steps=list(steps))
                store.set_agent_run(run["id"], target=db, status="timeout",
                                    tools=[s.get("title") for s in list(steps)], error=why)
            except Exception as e:                            # noqa: BLE001
                print(f"[lc-agent] watchdog could not resolve: {type(e).__name__}: {e}", flush=True)
            return

    # BEFORE the watchdog is armed, so it reads budgets that are known to nest.
    _resolve_budgets()
    _check_tool_budget_nesting()

    try:
        # ── permission gate FIRST (before the ack, before any model call) ─────
        ok, why = _asker_can_use((asker or {}).get("id"), workspace_id)
        if not ok:
            if _claim():
                placeholder = _post(scope, parent_id, thread_id, why, author, recips,
                                    status="error", db=db)
                store.set_agent_run(run["id"], target=db, status="refused",
                                    agent_message_id=(placeholder or {}).get("id"), error="authz")
            return

        # ── ack, immediately: a persisted row, not just an event ──────────────
        placeholder = _post(scope, parent_id, thread_id, "_Looking into that…_", author, recips,
                            status="thinking", db=db)
        if not placeholder:
            store.set_agent_run(run["id"], target=db, status="error", error="could not post placeholder")
            return
        mid = placeholder["id"]
        store.set_agent_run(run["id"], target=db, agent_message_id=mid)
        _typing(recips, scope, parent_id, author)
        # ARMED ONLY NOW — there is a message to resolve, so from here on every exit path is covered.
        threading.Thread(target=_watchdog, args=(mid,), daemon=True,
                         name=f"lc-agent-wd-{run['id'][:8]}").start()

        # This legacy switch governs only the opt-in tool loop. Plain Wire chat must remain usable
        # when an operator has intentionally disabled agentic tools.
        if _tool_mode_enabled() and os.environ.get("LC_AGENT_LOOP", "1") != "1":
            if _claim():
                _finish(mid, "_The optional agent tools are disabled on this deployment._", recips, scope,
                        parent_id, db=db, status="done", steps=[])
                store.set_agent_run(run["id"], target=db, status="done")
            return

        # ── context ──────────────────────────────────────────────────────────
        ctx = turn
        built = agent_context.assemble(ctx, request)
        spec, model_key = _spec()
        from agentloop import prompts
        tool_mode = _tool_mode_enabled()
        # Tool mode remains available as an explicit deployment opt-in. The normal Wire path is
        # deliberately tool-free: it answers from the capped conversation context through the shared
        # AI Chat fallback chain, so a plain @Vernais mention cannot cold-start a worker or die on a
        # one-model provider error.
        tools = _tool_names() if tool_mode else []
        if tool_mode and _kg_tools_enabled() and any(n.startswith("kg_") or n == "graph_search" for n in tools):
            _ensure_kg_tools_bound()

        system = prompts.assemble(lane="livechat")
        convo = built["text"]
        who = agent_context.who_block(asker, channel_name, scope)
        msgs = [{"role": "system", "content": system}]
        if convo:
            msgs.append({"role": "system", "content": convo})
        msgs.append({"role": "system", "content": who})
        msgs.append({"role": "user", "content": request})
        print(f"[lc-agent] run {run['id'][:12]} model={model_key} ctx={built['tokens']}tok "
              f"layers={built['stats'].get('order')} mode={'tools' if tool_mode else 'normal'} "
              f"tools={len(tools)} "
              f"window={built['stats'].get('window', {}).get('mode')}", flush=True)

        # ── explicit initiative capture, ordinary chat, or the opt-in tool loop ───────────────
        cancel = _cancel_for(mid, workspace_id)
        answer_parts, errored, exhausted = [], False, False
        if _initiative_capture_requested(request):
            # Initiative capture originally existed only as a tool-loop action. Normal Wire chat is
            # intentionally tool-free for reliability, which stranded the exact natural-language
            # request people use in a shared channel: "@Vernais attach this to an initiative." Build
            # the same human-confirmed card directly here, before any model chat reply can hand-wave
            # that it will look something up. A one-message prior span is allowed only on this explicit
            # path; the card still requires a click before it can create or attach anything.
            from . import agent_capture
            _alive[0] = time.time()
            card, capture_answer = agent_capture.build_proposal(
                ctx, request_text=request, allow_single=True)
            if card:
                turn["_card"] = card
            loop_iter = iter([{"type": "content", "delta": capture_answer}])
            model_key = "initiative-capture"
        elif tool_mode:
            import agentloop
            loop_iter = agentloop.run(spec, msgs, tool_names=tools, trace=[],
                                      cancel_fn=cancel, max_turns=MAX_TURNS, max_sec=LOOP_MAX_SEC)
        else:
            loop_iter = _normal_chat_events(model_key, spec, msgs)
        for ev in loop_iter:
            # LIVENESS, recorded before anything is filtered. EVERY event counts, including the
            # `reasoning` deltas this lane otherwise drops — they are hundreds-per-turn noise for a
            # channel but they are perfectly good PROOF the run is alive, and the watchdog's whole job
            # is to tell "working" apart from "stuck".
            _alive[0] = time.time()
            et = ev.get("type")
            if et == "step":
                st = ev.get("step") or {}
                steps.append({"kind": st.get("kind") or "tool",
                              "title": str(st.get("title") or "")[:120],
                              "detail": str(st.get("detail") or "")[:160]})
                # Coalesce: the loop emits steps far faster than a channel should be written to, and the
                # realtime queue is bounded at 2000 with a full queue KILLING the connection.
                now = time.time()
                if now - last_push >= STEP_COALESCE_SEC:
                    last_push = now
                    shown = steps[-MAX_STEPS_SHOWN:]
                    _publish(recips, {"type": "agent_step", "scope": scope, "parent_id": parent_id,
                                      "message_id": mid, "steps": shown, "state": "running"})
            elif et == "content":
                # The loop emits content as {"type":"content","delta":…} — NOT "data". Reading the
                # wrong key silently produces an empty answer and the "nothing grounded" fallback,
                # which looks exactly like a model failure. `data` is accepted as a defensive
                # alternative, and G11 pins the key against the loop's real emit sites.
                answer_parts.append(ev.get("delta") or ev.get("data") or "")
            elif et == "model_used":
                # The shared chat fallback chain selected a healthy model. Keep the run receipt
                # truthful without exposing provider/model internals in the team conversation.
                model_key = str(ev.get("delta") or model_key)
            elif et == "exhausted":
                # NOT content. The loop gave up; that must not read like an answer.
                exhausted = True
            elif et == "error":
                errored = True
            # `reasoning` deltas are deliberately DROPPED — hundreds per turn, and a channel is not an
            # SSE pane. They would flood the bounded queue and kill sockets.
            if cancel():
                stopped = True
                break

        answer, removed_tool_payload = _strip_tool_call_payloads("".join(answer_parts))
        # A response made exclusively of internal calls is not an answer. Keep the failure internal
        # and use the normal friendly retry copy below; raw tool JSON must never be the last thing a
        # shared channel sees.
        errored = errored or (removed_tool_payload and not answer)
        if stopped:
            if _claim():
                body = (answer + "\n\n_Stopped._") if answer else "_Stopped._"
                _finish(mid, body, recips, scope, parent_id, db=db, status="stopped", steps=steps)
                store.set_agent_run(run["id"], target=db, status="stopped",
                                    tools=[s["title"] for s in steps])
            return
        if not answer:
            if _claim():
                body = ("I couldn't get a clean answer to that one. Try asking it a slightly different "
                        "way, or narrow it to a specific tool or time window."
                        if exhausted or errored else
                        "I don't have anything grounded to say about that here.")
                _finish(mid, body, recips, scope, parent_id, db=db, status="error", steps=steps)
                store.set_agent_run(run["id"], target=db, status="empty",
                                    tools=[s["title"] for s in steps], model=model_key)
            return

        # A tool may have stashed an interactive card on the turn scope (propose_initiatives). It
        # rides out on the SAME final message update, so the card and the prose land together and a
        # client that missed the websocket frame still gets both from the row.
        _card = turn.get("_card")
        if not _claim():
            # The watchdog already told the channel this run stopped, and other people have read that.
            # Silently rewriting it into an answer minutes later rewrites history in a shared room, so
            # the sealed verdict stands. Logged rather than vanished, because a dropped answer that
            # leaves no trace is how you end up unable to tell a slow run from a broken one.
            print(f"[lc-agent] run {run['id'][:12]} produced {len(answer)} chars AFTER the watchdog "
                  f"already resolved the message — dropped (the verdict is already on screen)",
                  flush=True)
            return
        _finish(mid, _neutralize_links(answer), recips, scope, parent_id, db=db, status="done",
                steps=steps, card=_card)
        store.set_agent_run(run["id"], target=db, status="done", model=model_key,
                            tools=[s["title"] for s in steps],
                            latency_ms=int((time.time() - t0) * 1000))

        # ── memory: only from a turn that actually completed ──────────────────
        # A cut-off or errored turn's "facts" are the least trustworthy thing in the system, and a
        # distilled half-sentence would be recalled into every later turn as if it were knowledge.
        try:
            import memory
            memory.remember_turn(f"lc:{parent_id}", request, answer)
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-agent] memory write skipped: {type(e).__name__}")
        _audit(scope, parent_id, asker, model_key, steps, t0, workspace_id, db)

    except Exception as e:                                    # noqa: BLE001
        import traceback
        traceback.print_exc()
        try:
            if _claim():
                if placeholder:
                    # RuntimeError is almost always the provider layer — say that, don't leak the class.
                    body = ("_I couldn't reach the model just now — try again in a moment._"
                            if isinstance(e, RuntimeError) else
                            "_Something went wrong on my side. Try asking again in a moment._")
                    _finish(placeholder["id"], body,
                            recips, scope, parent_id, db=db, status="error", steps=steps)
                store.set_agent_run(run["id"], target=db, status="error",
                                    error=f"{type(e).__name__}: {e}")
        except Exception:                                     # noqa: BLE001
            pass
    finally:
        # Disarm FIRST and unconditionally: if this is missed, every run leaves a thread parked on a
        # 150s wait, and a busy channel accumulates them.
        _settled.set()
        if token is not None and _TURN:
            try:
                _TURN.reset(token)
            except Exception:                                 # noqa: BLE001
                pass
        if started and actx:
            try:
                actx.reset_active()
            except Exception:                                 # noqa: BLE001
                pass


# ── helpers ───────────────────────────────────────────────────────────────────
def prewarm_kg_worker():
    """Boot this workspace's KG worker when the WIRE UI OPENS (no-op when KG tools are off).

    When `LC_AGENT_KG=0` (default) Vernais is conversation-only — no cold torch load. When KG is on:
    the AI-chat lane already warms from `/api/chat/threads`; Wire must too, or the FIRST tag after a
    restart pays a cold boot it cannot outlast (worker boot was MEASURED at 367s here vs a 90s poll).
    Best-effort — a failure here must never affect opening a channel.
    """
    if not _kg_tools_enabled():
        return
    if not ident.enabled():
        return
    try:
        import server
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] pre-warm unavailable: {type(e).__name__}: {e}")
        return
    # Reuse the chat lane's throttled pre-warm when that lane is on — same worker, same throttle, no
    # second implementation to drift.
    if getattr(server, "CHAT_AGENT_LANE", False):
        try:
            server._kg_prewarm_async()
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-agent] pre-warm failed: {type(e).__name__}: {e}")
        return
    # ...otherwise do it ourselves. Wire's agent is gated by LC_AGENT_ENABLED and NOT by
    # CHAT_AGENT_LANE, so simply deferring to a helper that early-returns on that flag would make this
    # a no-op precisely when someone has turned the OTHER lane off — a pre-warm that reports nothing
    # and does nothing is worse than not having one.
    try:
        import contextvars
        ctx = contextvars.copy_context()          # a fresh thread inherits NO contextvars → wrong KG

        def _warm():
            try:
                ctx.run(server._kg_worker_url)
            except Exception as e:                            # noqa: BLE001
                print(f"[lc-agent] pre-warm failed: {type(e).__name__}: {e}")

        threading.Thread(target=_warm, daemon=True, name="lc-kg-prewarm").start()
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] pre-warm could not start: {type(e).__name__}: {e}")


def _ensure_kg_tools_bound():
    """Reuse the server's own tool binding rather than duplicating it.

    `server._ensure_agent_bound()` is what wires `agentloop.tools_kg` to the resident kg_worker
    resolver (and the docs/platform tools with it). It is idempotent behind a module flag, so calling
    it here is free after the first time — and calling it is REQUIRED, because in a process where no
    chat turn has happened yet nothing else ever does.
    """
    try:
        import server
        server._ensure_agent_bound()
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] KG tool bind failed: {type(e).__name__}: {e}")


def _spec():
    """The model spec, from the server's own catalogue so Wire tracks the chat lane's models."""
    try:
        import server
        key = os.environ.get("LC_AGENT_MODEL") or server.DEFAULT_CHAT_MODEL
        spec = dict(server.CHAT_MODELS.get(key) or {})
        if spec:
            return spec, key
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] spec lookup failed: {type(e).__name__}: {e}")
    from brain import provider as _provider          # the ONE provider registry
    return {"provider": _provider.PRIMARY, "id": _provider.MODEL,
            "max_tokens": _provider.cap_output(8192)}, "fallback"


def _normal_chat_events(model_key, spec, msgs):
    """Yield ordinary chat events using AI Chat's tested provider-fallback chain.

    This is intentionally not ``agentloop.run(..., tool_names=[])``.  A bare generator only begins
    streaming when iterated, so a provider ``RuntimeError`` previously escaped the narrow construction
    try/except in this module.  More importantly, Wire had only one model attempt while AI Chat already
    retries the two healthy fallback models before declaring a failure.  Reusing that path makes a
    normal mention behave like normal chat: no tools, no cold worker, and no one-off provider failure
    rendered to the channel as ``RuntimeError``.
    """
    import server
    stream = getattr(server, "_chat_stream_with_fallback", None)
    if not callable(stream):
        raise RuntimeError("the shared chat fallback stream is unavailable")
    for kind, delta in stream(model_key, spec, msgs):
        if kind in ("reasoning", "content", "model_used"):
            yield {"type": kind, "delta": delta}


def _cancel_for(mid, workspace_id):
    """A STOP is scoped to the agent's own MESSAGE, not the thread — five people can mention the agent
    in one thread and each run must be independently stoppable.

    ⚠️ We do NOT branch on the shared cancel Event's `is_set()` after the loop. `cancel.clear()` only
    pops the registry slot and never resets the Event, so a cleanup call leaves it permanently set —
    the exact bug that silently killed the dashboard fallback for weeks. `stopped` is tracked locally
    from the in-loop check instead.
    """
    try:
        from webtool import cancel as _c
        ev = _c.register(mid, workspace_id)
        return lambda: bool(ev and ev.is_set())
    except Exception:                                         # noqa: BLE001
        return lambda: False


def _post(scope, parent_id, thread_id, body, author, recips, *, status, db):
    try:
        msg = store.create_message({
            "scope": scope, "parent_id": parent_id, "thread_id": thread_id or "",
            "content": body, "is_agent": True, "agent_status": status,
        }, target=db, author=author)
        _publish(recips, {"type": "message", "message": msg, "nonce": ""})
        return msg
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] could not post: {type(e).__name__}: {e}")
        return None


def _finish(mid, body, recips, scope, parent_id, *, db, status, steps, card=None):
    try:
        msg = store.update_agent_message(mid, content=body, status=status,
                                         steps=(steps or [])[-MAX_STEPS_SHOWN:], card=card, target=db)
        if msg:
            _publish(recips, {"type": "message_update", "message": msg})
        _publish(recips, {"type": "agent_step", "scope": scope, "parent_id": parent_id,
                          "message_id": mid, "steps": (steps or [])[-MAX_STEPS_SHOWN:],
                          "state": status})
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] finish failed: {type(e).__name__}: {e}")


def _typing(recips, scope, parent_id, author):
    """Reuse the EXISTING typing event — the UI already renders a typing row with the author's avatar
    and animated dots, so the agent's "thinking" state costs zero new frontend code and is ephemeral
    (nothing persisted, auto-pruned client-side)."""
    _publish(recips, {"type": "typing", "scope": scope, "parent_id": parent_id,
                      "user": {"id": (author or {}).get("id"), "name": (author or {}).get("name")}})


def _audit(scope, parent_id, asker, model, steps, t0, workspace_id, db):
    """One activity row per run, logging the ASKER as the actor — never the agent. Deliberately records
    WHICH tools ran and how long, and deliberately does NOT record message bodies: an audit log that
    quotes content is a second plaintext copy of an encrypted store."""
    try:
        import activity
        activity.record(
            "livechat_agent_run", category="livechat",
            title=f"Asked {ident.AGENT_NAME} in {'#' + parent_id if scope == 'channel' else 'a DM'}",
            detail=f"{len(steps)} tool step(s) · {model}",
            actor=asker, workspace_id=workspace_id, db=db,
            meta={"scope": scope, "parent_id": parent_id, "model": model,
                  "tools": [s.get("title") for s in steps][:20],
                  "latency_ms": int((time.time() - t0) * 1000)})
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-agent] audit skipped: {type(e).__name__}")
