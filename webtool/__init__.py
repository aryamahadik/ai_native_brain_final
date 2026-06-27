"""webtool — gives the user-selected chat model a live web-search tool (SearXNG) + a read_page
tool, with a Claude-style search timeline. Self-contained, runs in the chat server's .venv
(stdlib + httpx only — NO torch/brain imports). Wired into server.py's /api/chat/complete.

Public API:
    web_enabled()                         -> bool   (READ_WEB_SEARCH master switch)
    stream_web_chat(spec, msgs, last_user, thread_id=None) -> generator of SSE event dicts
    web_search(query, max_results, time_range)              -> raw results (the tool itself)
    route_hint(query)                     -> {lean, signal}  (inspectable internal-vs-external trace)
"""
from . import config
from . import cancel
from . import rerank
from .agent import stream_web_chat
from .deep import stream_deep_research
from .search import web_search, read_page
from .prompt import route_hint

__all__ = ["web_enabled", "deep_enabled", "stream_web_chat", "stream_deep_research",
           "web_search", "read_page", "route_hint", "rerank"]


def web_enabled():
    return config.enabled()


def deep_enabled():
    return config.DEEP_ENABLED
