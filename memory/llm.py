"""
memory.llm — the small LLM helper shared by extraction / reconcile / compaction / profile.

One non-streaming JSON call against the NVIDIA free endpoint (the same key the chat uses).
Cheap + background — never on the streaming hot path.
"""

import re
import json

import httpx

from .store import NVIDIA_CHAT_URL, NVIDIA_API_KEY, EXTRACT_MODEL


def complete(messages, max_tokens=700, model=None, temperature=0.2):
    """Return the assistant message content (string) for a non-streaming completion."""
    mdl = model or EXTRACT_MODEL
    body = {"model": mdl, "messages": messages, "temperature": temperature,
            "top_p": 1.0, "max_tokens": max_tokens, "stream": False}
    if mdl.startswith("openai/gpt-oss"):
        body["reasoning_effort"] = "low"  # fast; these are background calls
    headers = {"Authorization": f"Bearer {NVIDIA_API_KEY}", "Content-Type": "application/json"}
    r = httpx.post(NVIDIA_CHAT_URL, headers=headers, json=body, timeout=60)
    r.raise_for_status()
    return ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or ""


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
