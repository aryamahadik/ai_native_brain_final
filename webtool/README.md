# webtool — web search for the chat model

Gives the model the user picks in the chat UI a **live web-search tool** (via the user's
self-hosted **SearXNG**) plus a `read_page` tool, and renders a **Claude-style search timeline**
(query run → sources seen with favicons → site actually read → cited answer). Model-agnostic:
works for gpt-oss / kimi / glm (NVIDIA) and Gemini — only the query framing differs per model;
the tool is identical.

It is a **peer to the existing chat routes** (chat / lookup / investigation). The model itself
decides *when* to search (tool-calling), exactly like Claude/GPT/Gemini "web search on". The
graph routes (lookup/investigation) still own the customer's OWN connected data; web search only
answers EXTERNAL / public / current-world questions.

## Where it plugs in
Self-contained package, imported **in-process** by `server.py` (the chat `.venv` — no torch/brain).
Three small additive hooks in `server.py`:
1. `import webtool` (next to `import memory`).
2. In `chat_complete()` → `gen()`: on a pure-chat turn it runs `webtool.stream_web_chat(...)`; any
   failure *before* the model emits text falls through to the existing plain stream (chat never breaks).
3. `_route_chat_turn` system prompt: external/public/current questions → `chat` (so they reach the
   web tool); the customer's own event data → `lookup`.

Frontend: the web steps reuse the existing chat `step` event → `LookupTimeline` (extended with
favicon source cards in `ChatView.js` + styles in `chat.css`). Same UI as the rest of the chat.

## Setup (required: point it at YOUR SearXNG)
Add to `.env`:

```bash
READ_WEB_SEARXNG_URL=http://localhost:8080   # your SearXNG instance
```

Your SearXNG **must have the JSON format enabled** (otherwise `format=json` returns HTTP 403). In
its `settings.yml`:

```yaml
search:
  formats:
    - html
    - json
```

That's the only required config. Keys reuse the server's existing `NVIDIA_API_KEY` /
`GEMINI_API_KEY` — nothing new.

## Knobs (all `READ_WEB_*`, in `webtool/config.py`)
| env | default | purpose |
|---|---|---|
| `READ_WEB_SEARCH` | `1` | master switch; `0` = chat behaves exactly as before |
| `READ_WEB_SEARXNG_URL` | `http://localhost:8080` | your SearXNG base URL |
| `READ_WEB_MAX_RESULTS` | `6` | results per search |
| `READ_WEB_MAX_TURNS` | `6` | tool-call turns before a forced answer |
| `READ_WEB_READ_PAGE` | `1` | expose the `read_page` tool |
| `READ_WEB_MAX_RETRIES` / `READ_WEB_BACKOFF_*` | 4 / 1.6 / 30 / 0.5 | 429 backoff + jitter (Gemini free tier) |
| `READ_WEB_TEMPERATURE` | `0.3` | stable query framing |
| `READ_WEB_SEARXNG_ENGINES` | (instance default) | e.g. `google,duckduckgo,bing` |

## Test
```bash
python3 -m webtool.tests   # deterministic routing + plumbing checks, no network/model
```

## Honesty / safety
- Every external claim is cited inline as a markdown link; conflicting/thin sources are flagged.
- A down SearXNG or rate-limited model **degrades to normal chat** — it never fabricates or breaks
  the turn (graceful empty results → the model says it couldn't find current info).
- The trace log line per turn (`[webtool] … lean=… signal=… actions=[…]`) makes the
  internal-vs-external decision and every web action inspectable.
