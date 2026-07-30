"""The rolling per-channel brief @Vernais reads instead of the whole channel.

WHY A BRIEF AND NOT MORE HISTORY
Loading more of the channel makes the agent worse, measurably: 20-50% degradation from 10k→100k tokens
across 18 models, and on LongMemEval a ~300-token focused prompt beat ~113k tokens of raw history. So
the brief is capped at ~800 tokens and holds STANDING STATE — decisions, owners, open questions, current
status — not a transcript. Anthropic's own guidance is the same shape: memory works best holding stable
facts, not a running log.

WHY IT IS NEVER BUILT ON THE REQUEST PATH
Two independent reasons:
  1. It is an LLM call. Putting it inside a mention would add seconds to every reply.
  2. It sits in the CACHE PREFIX of the agent's prompt. Prompt-cache affinity is already wired and
     measured (0 → 13,973 of 13,974 tokens cached, −2.33s median), and any byte changed before a cache
     breakpoint invalidates everything after it. A brief regenerated per turn would destroy the cache on
     every single turn — which is precisely the cost it is supposed to avoid.

TRIGGER: ≥ N new messages OR ≥ H hours since the last brief, and ONLY for conversations that have
actually had an agent mention recently. Summarising channels nobody asks the agent about is pure spend.

NEVER SUMMARISE THE THREAD BEING ANSWERED IN. The mention's referents ("this", "that error", "the one
Leo posted") resolve against literal recent text. We compact the CHANNEL, never the live thread.
"""
from __future__ import annotations

import os
import threading
import time

from . import store

ENABLED = os.environ.get("LC_AGENT_SUMMARY", "1") == "1"
EVERY_MESSAGES = int(os.environ.get("LC_AGENT_SUMMARY_EVERY_MSGS", "150"))
EVERY_HOURS = float(os.environ.get("LC_AGENT_SUMMARY_EVERY_HOURS", "6"))
POLL_SEC = float(os.environ.get("LC_AGENT_SUMMARY_POLL_SEC", "900"))
MAX_INPUT_MSGS = int(os.environ.get("LC_AGENT_SUMMARY_INPUT_MSGS", "400"))
LLM_TIMEOUT = float(os.environ.get("LC_AGENT_SUMMARY_TIMEOUT", "90"))
ACTIVE_DAYS = float(os.environ.get("LC_AGENT_SUMMARY_ACTIVE_DAYS", "30"))

_PROMPT = (
    "You maintain a short standing brief for one team-chat conversation, for an AI teammate that will "
    "read it before answering questions there.\n\n"
    "Write the CURRENT STATE, not a history. Include only things that are still true and still useful: "
    "what this conversation is for, decisions that were made, who owns what, open questions, and the "
    "current status of anything in flight. Fold the previous brief in — keep what still holds, drop what "
    "has been superseded, and do not repeat the same fact twice.\n\n"
    "Rules: under 200 words. Plain sentences or short dashes. No preamble, no headings, no 'in this "
    "channel'. Names as written. If nothing of standing value has been said, reply with exactly: "
    "(nothing standing)"
)


def _build_one(scope, parent_id, db, model_hint=""):
    """Regenerate one brief. Returns True if written."""
    prev = store.get_agent_summary(scope, parent_id, target=db) or {}
    up_to = int(prev.get("up_to_seq") or 0)
    msgs, _capped = store.all_messages_for_context(scope, parent_id, limit=MAX_INPUT_MSGS, target=db)
    fresh = [m for m in msgs if int(m.get("seq") or 0) > up_to]
    if not fresh:
        return False
    lines = []
    for m in fresh[-MAX_INPUT_MSGS:]:
        txt = (m.get("content") or "").strip()
        if txt:
            lines.append(f"{(m.get('author_name') or '?')[:32]}: {txt[:400]}")
    if not lines:
        return False
    user = ""
    if (prev.get("text") or "").strip():
        user += "PREVIOUS BRIEF:\n" + prev["text"].strip() + "\n\n"
    user += "NEW MESSAGES SINCE THEN:\n" + "\n".join(lines)

    try:
        from brain import llm_core
        # `reasoning_effort="none"` deliberately: this is a condensation task, not a reasoning one, and
        # on Fireworks max_tokens bounds the WHOLE completion including hidden reasoning — a thinking
        # budget here would eat the output allowance and return an empty string.
        out, model_used = llm_core.call_llm_with_fallback(
            [{"role": "system", "content": _PROMPT}, {"role": "user", "content": user}],
            max_tokens=900, timeout=LLM_TIMEOUT, temperature=0.0,
            reasoning_effort="none", return_model=True)
        model_hint = model_hint or model_used
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-summary] llm failed for {parent_id}: {type(e).__name__}: {e}")
        return False
    text = (out or "").strip()
    if not text or text.lower().startswith("(nothing standing"):
        # Still advance the watermark, or we re-summarise the same quiet stretch forever.
        store.put_agent_summary(scope, parent_id, prev.get("text") or "",
                                int(msgs[-1].get("seq") or 0), len(msgs), target=db)
        return False
    store.put_agent_summary(scope, parent_id, text, int(msgs[-1].get("seq") or 0), len(msgs),
                            model=model_hint, target=db)
    print(f"[lc-summary] brief updated for {scope}:{parent_id} ({len(text)} chars)", flush=True)
    return True


def _due(scope, parent_id, db):
    s = store.get_agent_summary(scope, parent_id, target=db)
    if not s:
        return True
    if store.count_messages_since(scope, parent_id, s.get("up_to_seq") or 0, target=db) >= EVERY_MESSAGES:
        return True
    try:
        from datetime import datetime, timezone
        ts = (s.get("updated_at") or "").rstrip("Z")
        age_h = (datetime.now(timezone.utc)
                 - datetime.fromisoformat(ts).replace(tzinfo=timezone.utc)).total_seconds() / 3600.0
        return age_h >= EVERY_HOURS
    except Exception:                                         # noqa: BLE001
        return False


def _conversations_with_agent_activity(db):
    """Only conversations that have actually invoked the agent — from lc_agent_runs."""
    try:
        rows = store._arcade("SELECT scope, parent_id, created_at FROM lc_agent_runs LIMIT 2000",
                             None, db) or []
    except Exception:                                         # noqa: BLE001
        return []
    cutoff = time.time() - ACTIVE_DAYS * 86400
    out = {}
    for r in rows:
        key = (r.get("scope"), r.get("parent_id"))
        if not key[1]:
            continue
        try:
            from datetime import datetime, timezone
            ts = datetime.fromisoformat((r.get("created_at") or "").rstrip("Z")).replace(
                tzinfo=timezone.utc).timestamp()
        except Exception:                                     # noqa: BLE001
            ts = time.time()
        if ts >= cutoff:
            out[key] = True
    return list(out)


def run_once(db, workspace_id=None):
    """One sweep for one workspace DB. Returns how many briefs were written."""
    if not ENABLED:
        return 0
    n = 0
    for scope, pid in _conversations_with_agent_activity(db):
        try:
            if _due(scope, pid, db) and _build_one(scope, pid, db):
                n += 1
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-summary] {pid} failed: {type(e).__name__}: {e}")
    return n


_started = False


def start():
    """Start the daemon. Mirrors act/poller.py: one thread, per-workspace context re-bound each tick
    (a fresh thread inherits NO contextvars), reset in `finally`, and a failure to enumerate workspaces
    SKIPS the tick rather than falling back to the global DB."""
    global _started
    if _started or not ENABLED:
        return
    _started = True

    def _loop():
        # Let the app finish booting before the first sweep.
        time.sleep(min(120.0, POLL_SEC))
        while True:
            try:
                _sweep_all()
            except Exception as e:                            # noqa: BLE001
                print(f"[lc-summary] sweep failed: {type(e).__name__}: {e}")
            time.sleep(POLL_SEC)

    threading.Thread(target=_loop, daemon=True, name="lc-agent-summary").start()
    print("[lc-summary] daemon started", flush=True)


def _sweep_all():
    try:
        from auth import db as adb, context as actx
        rows = adb.aq("SELECT id, db_name, kg_db_name FROM workspaces LIMIT 500") or []
    except Exception as e:                                    # noqa: BLE001
        # Fail CLOSED: without the workspace list we would summarise against the GLOBAL db.
        print(f"[lc-summary] workspace enumeration failed, skipping tick: {type(e).__name__}: {e}")
        return
    for w in rows:
        db, kg, wid = w.get("db_name"), w.get("kg_db_name"), w.get("id")
        if not db:
            continue
        try:
            actx.set_active(db, kg, wid)
            run_once(db, wid)
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-summary] workspace {wid} failed: {type(e).__name__}: {e}")
        finally:
            try:
                actx.reset_active()
            except Exception:                                 # noqa: BLE001
                pass
