"""
memory.llm — the small LLM helper shared by extraction / reconcile / compaction / profile.

Cheap + background — never on the streaming hot path. Every call now funnels through the
product fallback chain (`brain.llm_core.call_llm_with_fallback`: deepseek-v4-flash →
nemotron-3-ultra:free → nemotron-3-super:free) so a rate-limited primary transparently
falls to the next model.
"""

import re
import json


def complete(messages, max_tokens=700, model=None, temperature=0.2):
    """Return the assistant message content (string) for a non-streaming completion."""
    try:
        from brain import llm_core
    except Exception as e:
        print(f"[memory.llm] llm_core unavailable: {e}")
        return ""
    try:
        return llm_core.call_llm_with_fallback(
            messages,
            max_tokens=max_tokens,
            reasoning_effort="low",           # background use — cheap/fast
            json_mode=False,
            temperature=temperature,
            top_p=1.0,
        )
    except llm_core.LLMCoreError as e:
        print(f"[memory.llm] chain exhausted: {e}")
        return ""


def complete_json(messages, max_tokens=700, model=None):
    """Run `complete` and parse the first JSON object/array out of the reply."""
    return parse_json(complete(messages, max_tokens=max_tokens, model=model))


def parse_json(s):
    """Lenient extraction of the first {...} or [...] from a model reply."""
    if not s:
        return None
    m = re.search(r"\{.*\}", s, re.DOTALL) or re.search(r"\[.*\]", s, re.DOTALL)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None
