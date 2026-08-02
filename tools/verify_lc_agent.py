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

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

FAILS = []
PASSES = []


def check(gate, cond, msg):
    (PASSES if cond else FAILS).append(f"{gate}: {msg}")
    print(f"  {'PASS' if cond else 'FAIL'}  {gate}  {msg}")


# ── G1 mention detection ──────────────────────────────────────────────────────
def gate_mentions():
    print("\nG1 mention detection")
    from livechat import agent_identity as ident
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
    from livechat import agent_context as ac

    class FakeStore:
        pass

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
    # and the belt itself
    from livechat import agent
    names = set(agent._tool_names())
    for banned in ("deep_investigate", "memory_write", "conversation_search", "recent_chats",
                   "show_widget", "ask_user_input", "run_bash", "web_scrape_start", "write_artifact"):
        check("G6", banned not in names, f"belt excludes {banned}")
    for wanted in ("kg_count", "lc_read_thread", "lc_search_channel"):
        check("G6", wanted in names, f"belt includes {wanted}")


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


def main():
    print("=" * 74)
    print("@Vernais Wire agent — verification gates")
    print("=" * 74)
    for g in (gate_mentions, gate_author, gate_whitelist, gate_budgets, gate_context,
              gate_tool_scope, gate_links, gate_prompt, gate_index_privacy, gate_loop_guards,
              gate_event_keys, gate_turn_identity):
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
