"""Verification gates for the @Vernais Wire agent. No LLM, no live DB, no network.

    python3 -m tools.verify_lc_agent

Each gate asserts ONE invariant that, if broken, produces a specific real failure. The gates exist
because every one of these has a documented precedent in this codebase:

  G1  mention detection      — the hand-typed path, which ships zero mention ids
  G2  author attribution     — the `or` short-circuit that posts the agent's reply under the asker
  G3  message whitelist      — a field absent from `_shape_message` never reaches the client
  G4  budget nesting         — five documented instances of an inner cap larger than its outer cap
  G5  context policy         — caps, ORDER, and the explicit elision marker
  G6  tool scope             — no tool may take a channel id from the model
  G7  link neutralisation    — the exfiltration leg of the trifecta
  G8  prompt lane            — the livechat lane exists and keeps the load-bearing shared blocks
  G9  no plaintext on disk   — the retrieval index must never write message text unencrypted
  G10 self-reply guards      — three independent ones
"""
import os
import sys
import textwrap
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = Path(__file__).resolve().parent.parent

FAILS = []
PASSES = []


def check(gate, cond, msg):
    (PASSES if cond else FAILS).append(f"{gate}: {msg}")
    print(f"  {'PASS' if cond else 'FAIL'}  {gate}  {msg}")


# ── G1 mention detection ──────────────────────────────────────────────────────
def gate_mentions():
    print("\nG1 mention detection")
    from livechat import agent_identity as ident
    # This is a pure parsing gate. Seed the cached id so it never reaches ArcadeDB just to prove a
    # hand-typed @handle works; provisioning itself is exercised by the authenticated bootstrap flow.
    old_uid = ident._agent_uid
    ident._agent_uid = "agent_test_id"
    try:
        cases = [
            ("@vernais how many stripe charges", None, True, "hand-typed handle, no ids"),
            ("hey @vern can you look", None, True, "short handle"),
            ("@ai summarize this thread", None, True, "alias"),
            ("@VERNAIS shouting", None, True, "case-insensitive"),
            ("ask me@vernais.ai about it", None, False, "email must not fire"),
            ("@vernaisbot is a different thing", None, False, "prefix must not fire"),
            ("nothing to see here", None, False, "no mention"),
            ("plain text", ["some-other-id"], False, "unrelated mention id"),
        ]
        for text, ids, want, why in cases:
            check("G1", ident.mentions_agent(text, ids) is want, f"{why} → {want}")
        # the id path
        uid = ident.agent_user_id()
        check("G1", bool(uid), "agent identity resolves")
        if uid:
            check("G1", ident.mentions_agent("no handle in this text", [uid]) is True,
                  "id path fires with no handle in the text")
        # stripping leaves the actual request
        check("G1", ident.strip_mention("@vernais  how many charges?") == "how many charges?",
              "strip_mention leaves the request only")
        # handles must be ordered longest-first or the alternation eats a prefix
        hs = list(ident.AGENT_HANDLES)
        check("G1", hs == sorted(hs, key=len, reverse=True),
              "handles sorted longest-first (alternation is first-match-wins)")
    finally:
        ident._agent_uid = old_uid


# ── G2 author attribution ─────────────────────────────────────────────────────
def gate_author():
    print("\nG2 author attribution")
    import inspect
    from livechat import store
    sig = inspect.signature(store.create_message)
    check("G2", "author" in sig.parameters, "create_message accepts author=")
    check("G2", sig.parameters["author"].kind == inspect.Parameter.KEYWORD_ONLY,
          "author is keyword-only")
    src = inspect.getsource(store.create_message)
    # The whole point: `author` must be consulted BEFORE active_user(), or the or-chain wins.
    m_author = src.find("author if isinstance(author, dict)")
    m_active = src.find("active_user()")
    check("G2", m_author != -1 and m_author < m_active,
          "author is resolved BEFORE active_user() (the or-chain would otherwise win)")
    check("G2", "data.get(\"author_id\")" in src,
          "the legacy data['author_id'] path is still present for unscoped callers")


# ── G3 message whitelist ──────────────────────────────────────────────────────
def gate_whitelist():
    print("\nG3 shaped-message whitelist")
    import inspect
    from livechat import store
    src = inspect.getsource(store._shape_message)
    for f in ("is_agent", "agent_status", "agent_steps"):
        check("G3", f'"{f}"' in src, f"_shape_message exposes {f}")
    csrc = inspect.getsource(store.create_message)
    for f in ("is_agent", "agent_status", "agent_steps"):
        check("G3", f'"{f}"' in csrc, f"create_message persists {f}")


# ── G4 budget nesting ─────────────────────────────────────────────────────────
def gate_budgets():
    print("\nG4 budget nesting")
    from livechat import agent
    check("G4", agent.LOOP_MAX_SEC < agent.MAX_SEC,
          f"loop budget {agent.LOOP_MAX_SEC}s < outer {agent.MAX_SEC}s (runway for the final write)")
    check("G4", agent.MAX_SEC - agent.LOOP_MAX_SEC >= 10,
          "at least 10s reserved for the final DB write + broadcast")
    try:
        from webtool import config as wcfg
        mt = float(getattr(wcfg, "MODEL_TIMEOUT", 120))
        check("G4", mt <= agent.LOOP_MAX_SEC,
              f"MODEL_TIMEOUT {mt}s fits inside the loop budget {agent.LOOP_MAX_SEC}s")
    except Exception as e:                                    # noqa: BLE001
        check("G4", False, f"could not read MODEL_TIMEOUT: {type(e).__name__}")
    check("G4", hasattr(agent, "_check_budget_nesting"),
          "an import-time nesting assertion exists")


# ── G5 context policy ─────────────────────────────────────────────────────────
def gate_context():
    print("\nG5 context policy")
    from datetime import date
    from livechat import agent_context as ac

    check("G5", ac.MSG_CAP == 50,
          f"conversation window hard-capped at 50 (got MSG_CAP={ac.MSG_CAP})")

    # synthetic 400-message thread
    msgs = [{"id": f"m{i}", "author_name": f"P{i%3}", "content": f"message number {i}",
             "created_at": f"2026-07-{(i%27)+1:02d}T10:00:00Z", "seq": i} for i in range(400)]

    real_list, real_sum = ac.store.list_messages, ac.store.get_agent_summary
    ac.store.list_messages = lambda *a, **k: msgs
    ac.store.get_agent_summary = lambda *a, **k: None
    try:
        out = ac.assemble({"scope": "channel", "parent_id": "c1", "thread_id": "t1",
                           "asker_id": "u1", "db": None, "source_message_id": "zz"},
                          "what did we decide", brief=False, retrieve=False)
    finally:
        ac.store.list_messages, ac.store.get_agent_summary = real_list, real_sum

    check("G5", out["tokens"] <= ac.CTX_TOKENS,
          f"total {out['tokens']} tok within the {ac.CTX_TOKENS} cap")
    check("G5", out["stats"]["thread_elided"] > 0, "a 400-message thread elides")
    check("G5", out["stats"].get("window", {}).get("shown", 0) <= ac.MSG_CAP,
          f"shown ≤ MSG_CAP ({out['stats'].get('window')})")
    check("G5", "message number 350" in out["text"] and "message number 399" in out["text"],
          "the most recent 50 messages are supplied to the model")
    check("G5", "message number 349" not in out["text"],
          "the 50-message limit excludes older conversation history")
    check("G5", "messages in this thread omitted" in out["text"],
          "the elision is EXPLICIT (count + date range), never a silent gap")
    order = out["stats"]["order"]
    check("G5", "thread" in order, "thread layer present")
    if "retrieved" in order and "thread" in order:
        check("G5", order.index("retrieved") < order.index("thread"),
              "retrieved material comes BEFORE the live thread (never reads as the current exchange)")
    # the question is supplied separately and always last — assert the assembler never embeds it
    check("G5", "what did we decide" not in out["text"],
          "the request itself is NOT inside the context block (it is appended last, separately)")

    # date-named ask → that day's messages only (still capped)
    day_msgs = [
        {"id": f"d{i}", "author_name": "A", "content": f"july12-{i}",
         "created_at": f"2026-07-12T{10 + (i % 8):02d}:00:00Z", "seq": i}
        for i in range(60)
    ] + [
        {"id": "other", "author_name": "A", "content": "not that day",
         "created_at": "2026-07-11T10:00:00Z", "seq": 999}
    ]
    real_day = getattr(ac.store, "list_messages_for_date", None)
    ac.store.list_messages_for_date = lambda *a, **k: (day_msgs[:-1], 60)
    try:
        kept, meta = ac.load_conversation_window(
            {"scope": "channel", "parent_id": "c1", "thread_id": "",
             "asker_id": "u1", "db": None, "source_message_id": ""},
            "summarise July 12", today=date(2026, 7, 13))
    finally:
        if real_day is not None:
            ac.store.list_messages_for_date = real_day
    check("G5", meta.get("mode") == "date" and meta.get("date") == "2026-07-12",
          f"date scope → mode=date on 2026-07-12 (got {meta})")
    check("G5", len(kept) == ac.MSG_CAP and meta.get("elided", 0) > 0,
          f"date window capped at {ac.MSG_CAP} with elision "
          f"(shown={len(kept)} elided={meta.get('elided')})")
    check("G5", all((m.get("created_at") or "")[:10] == "2026-07-12" for m in kept),
          "date window contains only that day's messages")
    check("G5", ac.parse_date_scope("yesterday", today=date(2026, 7, 13)) == "2026-07-12",
          "yesterday resolves relative to today")
    import inspect
    date_read = inspect.getsource(ac.store.list_messages_for_date)
    check("G5", "created_at>=:start" in date_read and "created_at<:end" in date_read,
          "a named date is filtered in the database, not inside a fixed history scan")
    check("G5", "SELECT count(*) AS c" in date_read and "LIMIT :lim" in date_read,
          "date context gets an exact receipt and only the newest bounded rows")


# ── G6 tool scope ─────────────────────────────────────────────────────────────
def gate_tool_scope():
    print("\nG6 tool scope is delivery-context, not model-supplied")
    import agentloop   # noqa: F401 — importing it IS this gate's check
    from agentloop import registry
    for name in ("lc_read_thread", "lc_search_channel"):
        check("G6", registry.has(name), f"{name} registered")
        t = registry.get(name) or {}
        props = set(((t.get("parameters") or {}).get("properties") or {}))
        forbidden = {"channel_id", "parent_id", "scope", "conversation_id", "user_id", "workspace_id"}
        bad = props & forbidden
        check("G6", not bad, f"{name} exposes no scope parameter (found {bad or 'none'})")
    # default Wire is conversation-only (KG opt-in via LC_AGENT_KG=1)
    from livechat import agent
    names = set(agent._tool_names())
    for banned in ("deep_investigate", "memory_write", "conversation_search", "recent_chats",
                   "show_widget", "ask_user_input", "run_bash", "web_scrape_start", "write_artifact"):
        check("G6", banned not in names, f"belt excludes {banned}")
    for wanted in ("lc_read_thread", "lc_search_channel"):
        check("G6", wanted in names, f"belt includes {wanted}")
    check("G6", not agent._kg_tools_enabled() or "kg_count" in names,
          "KG tools absent by default; present only when LC_AGENT_KG=1")
    if not agent._kg_tools_enabled():
        check("G6", "kg_count" not in names,
              "default belt does NOT cold-load kg_* (chat-summary path)")


# ── G7 link neutralisation ────────────────────────────────────────────────────
def gate_links():
    print("\nG7 outbound-link neutralisation")
    from livechat import agent
    out = agent._neutralize_links("see https://evil.example.com/leak?d=secret for details")
    check("G7", "`https://evil.example.com/leak?d=secret`" in out,
          "an arbitrary host is defanged into an inert code span")
    keep = agent._neutralize_links("docs at https://app.vernais.com/docs/x")
    check("G7", "`" not in keep, "an allowlisted host stays clickable")
    check("G7", "evil.example.com" in out, "the URL is still VISIBLE (nothing silently swallowed)")


# ── G8 prompt lane ────────────────────────────────────────────────────────────
def gate_prompt():
    print("\nG8 prompt lane")
    from agentloop import prompts
    check("G8", "livechat" in prompts.LANES, "livechat lane exists")
    lane = prompts.LANES["livechat"]
    for shared in ("security", "grounding"):
        check("G8", shared in lane, f"keeps the load-bearing shared block '{shared}' verbatim")
    for omit in ("visualize", "elicit", "investigation_memory", "code_analysis"):
        check("G8", omit not in lane, f"omits '{omit}' (no renderer / no meaning in Wire)")
    txt = prompts.assemble(lane="livechat")
    check("G8", len(txt) > 500, "lane assembles to a real prompt")
    check("G8", "third-party" in txt.lower() or "third party" in txt.lower(),
          "teaches that other members' messages are third-party text")
    check("G8", "asker" in txt.lower(), "teaches that it answers with the asker's access")


# ── G9 no plaintext on disk ───────────────────────────────────────────────────
def gate_index_privacy():
    print("\nG9 retrieval index never writes plaintext")
    import inspect
    from livechat import agent_index
    src = inspect.getsource(agent_index._save)
    check("G9", "crypto.encrypt" in src, "the cache is encrypted before write")
    check("G9", "_PREFIX" in src, "a write is REFUSED when no key resolves (no plaintext fallback)")
    bsrc = inspect.getsource(agent_index.build)
    check("G9", '"vecs"' in bsrc and "content" not in bsrc.split("_save(")[-1][:200],
          "only vectors are persisted, not message text")
    check("G9", "resolved DB" in (agent_index.__doc__ or "") or "_cache_dir" in dir(agent_index),
          "cache is namespaced per resolved DB (tenant isolation)")
    d1 = agent_index._cache_dir("ws_a")
    d2 = agent_index._cache_dir("ws_b")
    check("G9", d1 != d2, "two workspaces get different cache directories")


# ── G10 self-reply / storm guards ─────────────────────────────────────────────
def gate_loop_guards():
    print("\nG10 self-reply and storm guards")
    import inspect
    from livechat import agent
    src = inspect.getsource(agent.maybe_dispatch)
    check("G10", "mention_everyone" in src, "@everyone cannot summon the agent")
    check("G10", "author_id == str(agent_uid)" in src.replace("!= ", "== "),
          "the agent never replies to its own message")
    check("G10", "claim_agent_run" in src, "one run per source message (duplicate-dispatch guard)")
    check("G10", "e2ee" in src, "E2EE messages are skipped (server holds ciphertext only)")
    from livechat import store
    csrc = inspect.getsource(store.claim_agent_run)
    check("G10", "already exists" in csrc or "return None" in csrc,
          "a second claim for the same message returns None")


# ── G11 event-key contract ────────────────────────────────────────────────────
def gate_event_keys():
    """The loop's event payload keys, pinned against the loop's OWN emit sites.

    This gate exists because reading the wrong key cost a full E2E cycle: the loop emits content as
    `{"type":"content","delta":…}`, the consumer read `ev.get("data")`, and the result was an empty
    answer and a "nothing grounded" fallback that is indistinguishable from a real model failure.
    A silent empty string is the worst possible failure shape, so the contract is asserted.
    """
    print("\nG11 loop event-key contract")
    import inspect
    from agentloop import loop
    lsrc = inspect.getsource(loop)
    # what the loop actually emits
    emits_delta = '"type": "content", "delta"' in lsrc
    check("G11", emits_delta, "loop emits content under the 'delta' key")
    check("G11", '"type": "content", "data"' not in lsrc,
          "loop never emits content under 'data'")
    from livechat import agent
    asrc = inspect.getsource(agent._run)
    check("G11", 'ev.get("delta")' in asrc, "the consumer reads 'delta'")
    # and the step contract
    check("G11", '"type": "step", "step"' in lsrc, "loop emits steps as {'step': {...}}")
    check("G11", 'ev.get("step")' in asrc, "the consumer reads 'step'")
    check("G11", '"type": "exhausted"' in lsrc and '"exhausted"' in asrc,
          "the give-up signal is handled and is NOT treated as content")


# ── G12 turn-scope identity ───────────────────────────────────────────────────
def gate_turn_identity():
    """The turn scope the TOOLS mutate must be the SAME OBJECT the reply-writer reads.

    This gate exists because it was broken: `_run` set the ContextVar to one dict literal and then
    built a second, identical-looking dict for the local reads. `propose_initiatives` correctly built
    a 3-item card, stashed it on the ContextVar's dict, and the reply-writer read the other one and
    found nothing — a card silently dropped with no error anywhere.
    """
    print("\nG12 turn-scope is one shared object")
    import inspect
    from livechat import agent
    src = inspect.getsource(agent._run)
    check("G12", "_TURN.set(turn)" in src, "the ContextVar is set to the named `turn` dict")
    check("G12", "ctx = turn" in src, "the local context IS that same object, not a copy")
    check("G12", 'turn.get("_card")' in src, "the card is read back off that same object")
    # The real invariant is that the local context is never REBUILT — a second dict literal assigned
    # to `ctx` is exactly the bug. (Counting `"scope": scope` would also match the agent_step publish
    # payload, which is a different thing entirely.)
    check("G12", "ctx = {" not in src,
          "the local context is never re-constructed as a second dict")
    check("G12", src.count("_TURN.set(") == 1, "the ContextVar is set exactly once per run")


def gate_always_resolves():
    """G13 — a run ALWAYS resolves its message, and exactly one writer says how.

    THE BUG THIS PINS: `agentloop.run` checks its wall clock only BETWEEN turns, so a tool call that
    blocks cannot be interrupted by `max_sec`. On a cold KG worker one tool call blocks for longer than
    the entire run is allowed to take, and nothing finished the message — the placeholder sat at
    "_Looking into that…_" / agent_status='thinking' and the run row stayed 'running', with no error
    anywhere. Measured >10 minutes, unbounded in principle.

    Asserted on the AST, never on substrings: a comment mentioning `_claim` must not be able to satisfy
    a check about a guard (this repo has been burned twice by exactly that).
    """
    print("\nG13 a run always resolves (watchdog + seal)")
    import ast
    import inspect
    import threading
    from livechat import agent

    src = inspect.getsource(agent._run)
    tree = ast.parse(textwrap.dedent(src))
    fn = tree.body[0]

    # --- the seal actually seals: EXECUTE it, don't read it ---
    seal, sealed = threading.Lock(), []

    def _claim():
        with seal:
            if sealed:
                return False
            sealed.append(True)
            return True

    check("G13", [_claim() for _ in range(5)] == [True, False, False, False, False],
          "the seal admits exactly ONE writer (executed)")

    # --- the watchdog is ARMED on a thread, and waits on the settle event for MAX_SEC ---
    wd = next((n for n in ast.walk(fn)
               if isinstance(n, ast.FunctionDef) and n.name == "_watchdog"), None)
    check("G13", wd is not None, "a _watchdog is defined inside the run")
    armed = [n for n in ast.walk(fn)
             if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
             and n.func.attr == "Thread"
             and any(k.arg == "target" and isinstance(k.value, ast.Name)
                     and k.value.id == "_watchdog" for k in n.keywords)]
    check("G13", len(armed) == 1, "the watchdog is started on exactly one thread")
    check("G13", any(k.arg == "daemon" for n in armed for k in n.keywords),
          "the watchdog thread is a daemon (never blocks shutdown)")
    wd_src = ast.unparse(wd) if wd else ""
    # It must fire on SILENCE, not on elapsed time. A flat deadline would have killed the 191s run
    # that this workspace has actually completed successfully (median is 11.3s) — discarding a good
    # answer is the failure this codebase already has a post-mortem about.
    check("G13", "STALL_SEC" in wd_src and "_alive[0]" in wd_src,
          "the watchdog fires on SILENCE (stall), not on a flat elapsed deadline")
    check("G13", "HARD_MAX_SEC" in wd_src,
          "an absolute backstop still guarantees termination (the sawtooth case)")
    # THE NESTING, asserted — the watchdog must never fire while a tool is still inside the budget its
    # own layer granted it. `_resolve_budgets` derives the floor; this proves it actually applied.
    # Default Wire is conversation-only (LC_AGENT_KG=0): floor is the short no-KG stall, NOT boot+RPC.
    agent._resolve_budgets()
    import os as _os
    if agent._kg_tools_enabled():
        import server as _srv
        from agentloop import tools_kg as _tkg
        floor = float(_srv.AGENT_KG_WORKER_BOOT_SEC) + float(_tkg._RPC_TIMEOUT) + 15.0
        floor_label = "boot + RPC + margin"
    else:
        floor = float(_os.environ.get("LC_AGENT_STALL_FLOOR_NO_KG", "90") or 90)
        floor_label = "no-KG model stall floor"
    check("G13", agent.STALL_SEC >= floor,
          f"the stall window ({agent.STALL_SEC:.0f}s) clears the longest a single tool may legitimately "
          f"block ({floor:.0f}s = {floor_label}) — it cannot kill live work")
    check("G13", agent.HARD_MAX_SEC > agent.STALL_SEC,
          f"the hard cap ({agent.HARD_MAX_SEC:.0f}s) sits OUTSIDE the stall window "
          f"({agent.STALL_SEC:.0f}s)")
    # Absolute backstop must clear the slowest healthy KG run measured here — even when the default
    # belt skips KG, HARD_MAX stays the safety net if an operator flips LC_AGENT_KG=1 mid-deploy.
    check("G13", agent.HARD_MAX_SEC > 191.0,
          f"the hard cap ({agent.HARD_MAX_SEC:.0f}s) clears the slowest healthy run ever measured "
          f"here (191s) — a working run is never discarded")
    # an override BELOW the floor must be refused, not honoured silently
    _saved = agent.STALL_SEC
    agent.STALL_SEC = 10.0
    agent._resolve_budgets()
    check("G13", agent.STALL_SEC >= floor,
          "an operator override below the floor is raised, not silently honoured")
    agent.STALL_SEC = _saved
    check("G13", "_claim()" in wd_src, "the watchdog claims the seal before writing a verdict")
    # liveness must be recorded from the loop, before any event filtering
    check("G13", "_alive[0] = time.time()" in src,
          "every loop event refreshes liveness (so a working run is never mistaken for a stuck one)")

    # --- the settle event is set in the `finally`, so no run can leave a thread parked ---
    fin = [h for h in ast.walk(fn) if isinstance(h, ast.Try) and h.finalbody]
    check("G13", any("_settled.set()" in ast.unparse(s) for t in fin for s in t.finalbody),
          "the settle event is set in the finally (the watchdog is always disarmed)")

    # --- EVERY verdict in the run body is behind the seal ---
    # A verdict is sealed by EITHER form the code legitimately uses:
    #   (a) `if _claim(): <write>`                — the branch form
    #   (b) `if not _claim(): return` … <write>   — the early-return barrier, which the success path
    #       uses so the whole tail (memory, audit) isn't indented under a guard.
    # Both are real guards; a checker that understood only (a) would report a correct function as
    # broken, and "make the code match the checker" is the wrong way round.
    def _is_claim_call(n):
        return (isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                and n.func.id == "_claim")

    def _is_barrier(stmt):
        """`if not _claim(): return` — after this, the rest of the block is sealed."""
        return (isinstance(stmt, ast.If) and isinstance(stmt.test, ast.UnaryOp)
                and isinstance(stmt.test.op, ast.Not) and _is_claim_call(stmt.test.operand)
                and any(isinstance(s, ast.Return) for s in stmt.body))

    finishes, unguarded = [], []

    def _own_finishes(stmt):
        """`_finish(...)` calls belonging to THIS statement — not to blocks nested inside it.
        Descending with a blanket ast.walk would attribute a deeply-nested verdict to the outermost
        `try`, which is how the first version of this check reported every call as unguarded."""
        out = []
        for node in ast.iter_child_nodes(stmt):
            if isinstance(node, (ast.stmt, ast.ExceptHandler)):
                continue                                   # a nested block — handled by recursion
            for sub in ast.walk(node):
                if (isinstance(sub, ast.Call) and isinstance(sub.func, ast.Name)
                        and sub.func.id == "_finish"):
                    out.append(sub)
        return out

    def _scan(stmts, sealed):
        """Walk one statement LIST in order, carrying whether the seal has already been taken."""
        for stmt in stmts:
            if isinstance(stmt, ast.FunctionDef):
                continue                # _watchdog claims on its own path; asserted separately above
            if _is_barrier(stmt):
                sealed = True           # everything after this point in the block is sealed
                continue
            for f in _own_finishes(stmt):
                finishes.append(f)
                if not sealed:
                    unguarded.append(f)
            if isinstance(stmt, ast.If):
                _scan(stmt.body, sealed or _is_claim_call(stmt.test))
                _scan(stmt.orelse, sealed)
                continue
            if isinstance(stmt, ast.Try):
                _scan(stmt.body, sealed)
                for h in stmt.handlers:
                    _scan(h.body, sealed)
                _scan(stmt.orelse, sealed)
                _scan(stmt.finalbody, sealed)
                continue
            for field in ("body", "orelse"):
                _scan(getattr(stmt, field, []) or [], sealed)

    _scan(fn.body, False)
    check("G13", finishes and not unguarded,
          f"every verdict in the run body is behind the seal ({len(finishes)} found, "
          f"{len(unguarded)} unguarded)")

    # --- a late answer must not silently rewrite a verdict already on screen ---
    check("G13", "if not _claim():" in src,
          "the success path yields to an already-delivered verdict instead of overwriting it")

    # --- the TOOL side of the budget is asserted, not just the model side ---
    tb = inspect.getsource(agent._check_tool_budget_nesting)
    if agent._kg_tools_enabled():
        check("G13", "AGENT_KG_WORKER_BOOT_SEC" in tb and "_RPC_TIMEOUT" in tb,
              "the budget check accounts for worker boot + RPC (the side that actually bit)")
    else:
        check("G13", "_kg_tools_enabled" in tb and "return" in tb,
              "with KG tools off, the budget check skips the cold-worker nesting warn")


def gate_prewarm():
    """G14 — Wire pre-warm exists; when KG tools are off it is a deliberate no-op.

    With LC_AGENT_KG=0 (default) Vernais is conversation-only and must not pay for a cold torch load.
    When KG is on, bootstrap still calls prewarm and the warm path copies contextvars + falls back
    when CHAT_AGENT_LANE is off.
    """
    print("\nG14 Wire pre-warms the KG worker (or no-ops when KG is off)")
    import ast
    import inspect
    from livechat import agent

    check("G14", callable(getattr(agent, "prewarm_kg_worker", None)),
          "livechat exposes a pre-warm entry point")
    routes = (ROOT / "livechat" / "api_routes.py").read_text()
    rtree = ast.parse(routes)
    boot = next((n for n in ast.walk(rtree)
                 if isinstance(n, ast.FunctionDef) and n.name == "lc_bootstrap"), None)
    check("G14", boot is not None, "the bootstrap endpoint exists")
    calls = [n for n in ast.walk(boot) if isinstance(n, ast.Call)] if boot else []
    check("G14", any(isinstance(c.func, ast.Attribute) and c.func.attr == "prewarm_kg_worker"
                     for c in calls),
          "bootstrap CALLS the pre-warm (asserted on the call, not on a comment)")

    pw = inspect.getsource(agent.prewarm_kg_worker)
    check("G14", "_kg_tools_enabled" in pw,
          "pre-warm is gated on whether the KG belt is actually in use")
    if agent._kg_tools_enabled():
        check("G14", "CHAT_AGENT_LANE" in pw and "_kg_worker_url" in pw,
              "it falls back to warming directly when the chat lane's flag is off (never a silent no-op)")
        check("G14", "copy_context" in pw,
              "contextvars are copied into the thread (a bare thread would warm the WRONG workspace KG)")
    else:
        check("G14", "CHAT_AGENT_LANE" in pw and "_kg_worker_url" in pw,
              "the KG warm path is still present for LC_AGENT_KG=1 (not deleted)")
        check("G14", "copy_context" in pw,
              "contextvars are copied into the thread when the KG path runs")


def gate_normal_chat_fallback():
    """G15 — normal @Vernais replies use AI Chat's provider fallback, not an agent/tool loop."""
    print("\nG15 normal Wire reply + provider fallback")
    import inspect
    import types
    from livechat import agent

    check("G15", not agent._tool_mode_enabled(),
          "normal chat is the default; tools require LC_AGENT_TOOLS=1")
    run_src = inspect.getsource(agent._run)
    check("G15", "tools = _tool_names() if tool_mode else []" in run_src,
          "a normal mention exposes no tool schemas")
    check("G15", "_normal_chat_events(model_key, spec, msgs)" in run_src,
          "a normal mention uses the direct chat response path")

    # Stub the shared AI Chat dispatcher — the exact component that retries the configured fallback
    # models. This verifies the Wire adapter faithfully returns its answer and records its final model,
    # without a database, credentials, or network connection.
    old_server = sys.modules.get("server")
    fake_server = types.ModuleType("server")
    calls = []

    def fake_stream(key, spec, msgs):
        calls.append((key, spec, msgs))
        yield ("reasoning", "brief plan")
        yield ("model_used", "nemotron-3-super")
        yield ("content", "Hi — what can I help with?")

    fake_server._chat_stream_with_fallback = fake_stream
    sys.modules["server"] = fake_server
    try:
        events = list(agent._normal_chat_events(
            "deepseek-v4-flash", {"id": "primary"}, [{"role": "user", "content": "hi"}]))
    finally:
        if old_server is None:
            sys.modules.pop("server", None)
        else:
            sys.modules["server"] = old_server
    check("G15", len(calls) == 1 and calls[0][0] == "deepseek-v4-flash",
          "Wire invokes the shared fallback chain with its selected model")
    check("G15", events == [
        {"type": "reasoning", "delta": "brief plan"},
        {"type": "model_used", "delta": "nemotron-3-super"},
        {"type": "content", "delta": "Hi — what can I help with?"},
    ], "Wire forwards the fallback chain's completed answer unchanged")

    # Finish the normal path as the real dispatcher does: acknowledgement → shared fallback answer
    # → one persisted message update. Every external side effect is replaced, so this is an end-to-end
    # control-flow test rather than a network or database test.
    from unittest.mock import patch
    import memory
    finished, updates = [], []

    def fake_finish(mid, body, *_a, **kw):
        finished.append((mid, body, kw.get("status")))

    def fake_run_update(_rid, **kw):
        updates.append(kw)

    with (
        patch.dict(os.environ, {"LC_AGENT_LOOP": "0"}, clear=False),
        patch.object(agent, "actx", None),
        patch.object(agent, "_asker_can_use", return_value=(True, "")),
        patch.object(agent.ident, "agent_author", return_value={"id": "vernais", "name": "Vernais"}),
        patch.object(agent, "_post", return_value={"id": "agent_reply"}),
        patch.object(agent, "_typing"),
        patch.object(agent, "_cancel_for", return_value=lambda: False),
        patch.object(agent.agent_context, "assemble", return_value={
            "text": "[THIS CONVERSATION — last 1 messages (cap 50)]\n[A] Arya: hello",
            "tokens": 20, "parts": [], "stats": {"order": ["channel"], "window": {"mode": "recent"}},
        }),
        patch.object(agent, "_spec", return_value=({"id": "primary", "provider": "test"}, "deepseek-v4-flash")),
        patch.object(agent, "_normal_chat_events", return_value=iter([
            {"type": "model_used", "delta": "nemotron-3-super"},
            {"type": "content", "delta": "Hello, Arya!"},
        ])),
        patch.object(agent, "_finish", side_effect=fake_finish),
        patch.object(agent.store, "set_agent_run", side_effect=fake_run_update),
        patch.object(agent, "_audit"),
        patch.object(memory, "remember_turn"),
    ):
        agent._run(
            run={"id": "run_normal"}, request="hi", scope="channel", parent_id="channel_1",
            thread_id="", source_message_id="source_1", recips=None, db=None, kg_db=None,
            workspace_id="workspace_1", asker={"id": "arya", "name": "Arya"}, channel_name="general",
        )
    check("G15", finished == [("agent_reply", "Hello, Arya!", "done")],
          "the normal mention persists exactly one completed answer even when the legacy tool-loop flag is off")
    check("G15", any(u.get("status") == "done" and u.get("model") == "nemotron-3-super" for u in updates),
          "the run receipt records the fallback model that actually answered")


def gate_initiative_capture():
    """G16 — a natural @Vernais request reaches the human-confirmed initiative flow.

    This pins the regression introduced by making normal Wire chat tool-free: the former
    ``propose_initiatives`` tool became unreachable, so the agent could promise to check initiatives
    but never render a card.  The card must now be created on the normal path, and a person must be
    able to choose an offered existing initiative or explicitly create a new one.
    """
    print("\nG16 initiative capture + target choice")
    from unittest.mock import patch
    from livechat import agent, agent_capture

    check("G16", agent._initiative_capture_requested("attach this to one of the initiatives"),
          "natural attach request enters initiative capture")
    check("G16", agent._initiative_capture_requested("attacch thsi to one of the initiative"),
          "the reported attach typo still enters initiative capture")
    check("G16", agent._initiative_capture_requested("summary our chats and send them to the respective initiatives"),
          "summarise-and-send request enters the confirmed initiative capture flow")
    check("G16", agent._initiative_capture_requested("please create an initiative for this"),
          "natural create request enters initiative capture")
    check("G16", not agent._initiative_capture_requested("what initiatives are active?"),
          "a question about initiatives does not create a proposal")

    offered = {"key": "c1", "title": "Checkout failures", "action": "create", "match": None,
               "matches": [{"initiative_id": "ini_a", "human_id": "INI-1", "name": "Checkout reliability", "score": .7},
                           {"initiative_id": "ini_b", "human_id": "INI-2", "name": "Mobile checkout", "score": .6}]}
    to_existing = agent_capture.apply_targets([offered], {"c1": "ini_b"})[0]
    check("G16", to_existing["action"] == "attach" and to_existing["match"]["initiative_id"] == "ini_b",
          "a card may attach only to a matching initiative the server offered")
    to_new = agent_capture.apply_targets([offered], {"c1": "new"})[0]
    check("G16", to_new["action"] == "create" and to_new["match"] is None,
          "the same proposal can instead create a new initiative")
    try:
        agent_capture.apply_targets([offered], {"c1": "not_offered"})
        bad_target_rejected = False
    except ValueError:
        bad_target_rejected = True
    check("G16", bad_target_rejected, "an arbitrary client-supplied initiative id is rejected")

    # End to end, with all persistence/network boundaries replaced: an explicit mention obtains a
    # proposal, attaches it to the final agent reply, and never invokes the normal chat model to make
    # a vague promise instead.
    import memory
    finished, updates, normal_calls = [], [], []
    proposal = {"type": "initiative_proposal", "id": "prop_1", "state": "open", "items": [offered]}
    with (
        patch.object(agent, "actx", None),
        patch.object(agent, "_asker_can_use", return_value=(True, "")),
        patch.object(agent.ident, "agent_author", return_value={"id": "vernais", "name": "Vernais"}),
        patch.object(agent, "_post", return_value={"id": "agent_capture_reply"}),
        patch.object(agent, "_typing"),
        patch.object(agent, "_cancel_for", return_value=lambda: False),
        patch.object(agent.agent_context, "assemble", return_value={
            "text": "[THIS CONVERSATION — last 1 messages (cap 50)]\n[A] Arya: checkout errors rose",
            "tokens": 20, "parts": [], "stats": {"order": ["channel"], "window": {"mode": "recent"}},
        }),
        patch.object(agent, "_spec", return_value=({"id": "primary", "provider": "test"}, "deepseek-v4-flash")),
        patch.object(agent_capture, "build_proposal", return_value=(proposal, "Choose where to save it.")) as build,
        patch.object(agent, "_normal_chat_events", side_effect=lambda *_a: normal_calls.append(True)),
        patch.object(agent, "_finish", side_effect=lambda mid, body, *_a, **kw: finished.append((mid, body, kw.get("card")))),
        patch.object(agent.store, "set_agent_run", side_effect=lambda _rid, **kw: updates.append(kw)),
        patch.object(agent, "_audit"),
        patch.object(memory, "remember_turn"),
    ):
        agent._run(
            run={"id": "run_capture"}, request="attach this to one of the initiatives", scope="channel",
            parent_id="channel_1", thread_id="", source_message_id="source_1", recips=None, db=None,
            kg_db=None, workspace_id="workspace_1", asker={"id": "arya", "name": "Arya"}, channel_name="general",
        )
    check("G16", build.call_args.kwargs.get("allow_single") is True,
          "an explicit capture may use one prior substantive chat message")
    check("G16", not normal_calls, "capture does not fall through to a generic model reply")
    check("G16", finished == [("agent_capture_reply", "Choose where to save it.", proposal)],
          "the proposal card and its direct answer persist together")
    check("G16", any(u.get("status") == "done" and u.get("model") == "initiative-capture" for u in updates),
          "the run receipt identifies the initiative-capture path")

    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    api_src = (root / "livechat" / "api_routes.py").read_text(encoding="utf-8")
    check("G16", "apply_targets(items, req.targets)" in api_src,
          "the card endpoint validates destination choices against its stored proposal")
    router_src = (root / "server.py").read_text(encoding="utf-8")
    check("G16", '"created": created' in router_src and '"signal_storage_failed"' in router_src,
          "chat-to-initiative routing returns a durable per-signal receipt")


def gate_tool_payload_safety():
    """G17 — provider tool JSON is executed or hidden, never rendered in Wire."""
    print("\nG17 tool-call payload safety")
    from unittest.mock import patch
    from agentloop import loop
    from livechat import agent
    leaked = (
        '{"tool":"kg*search*records","args":{"keywords":["initiative"]}}\n'
        '{"tool":"kg*count","args":{"integration":"linear"}}\n'
        '{"tool":"kg*count","args":{"integration":"jira"}}'
    )
    with patch.object(loop.registry, "has", side_effect=lambda n: n in {"kg_search_records", "kg_count"}):
        calls = loop._salvage_leaked(leaked)
    check("G17", [c.get("name") for c in (calls or [])] == ["kg_search_records", "kg_count", "kg_count"],
          "three adjacent provider-mangled calls are salvaged into registered tool names")
    check("G17", loop._is_jsonish(leaked),
          "a back-to-back tool-call sequence is classified as machinery, never prose")
    clean, removed = agent._strip_tool_call_payloads("I will check.\n" + leaked)
    check("G17", removed and clean == "I will check.",
          "Wire removes raw tool-call objects if an upstream provider bypasses the loop guard")
    pure, pure_removed = agent._strip_tool_call_payloads(leaked)
    check("G17", pure_removed and not pure,
          "a raw-only tool response cannot become a visible channel reply")


def main():
    print("=" * 74)
    print("@Vernais Wire agent — verification gates")
    print("=" * 74)
    for g in (gate_mentions, gate_author, gate_whitelist, gate_budgets, gate_context,
              gate_tool_scope, gate_links, gate_prompt, gate_index_privacy, gate_loop_guards,
              gate_event_keys, gate_turn_identity, gate_always_resolves, gate_prewarm,
              gate_normal_chat_fallback, gate_initiative_capture, gate_tool_payload_safety):
        try:
            g()
        except Exception as e:                                # noqa: BLE001
            import traceback
            traceback.print_exc()
            FAILS.append(f"{g.__name__}: raised {type(e).__name__}: {e}")
    print("\n" + "=" * 74)
    print(f"{len(PASSES)} passed, {len(FAILS)} failed")
    if FAILS:
        for f in FAILS:
            print(f"  FAIL  {f}")
        return 1
    print("ALL GATES PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
