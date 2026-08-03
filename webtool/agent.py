"""The web-research agent loop: the user-picked model gets the web tools and DECIDES when to
search/read; we run the tools, stream a Claude-style timeline (query run → sources seen → site
read, each with a favicon), and let the model synthesize a cited answer. Mirrors the deep
investigation's decompose→gather→synthesize shape, but over the web instead of the graph.

Entry point: `stream_web_chat(spec, msgs, last_user, thread_id=None)` — a generator of SSE-shaped
event dicts ({type:'reasoning'|'content'|'step'|'done'|'error', ...}). Model-agnostic: NVIDIA
(gpt-oss/kimi/glm) and Gemini both supported through `providers`. Provider-agnostic by design —
swap the model, the tool stays identical.

Robustness: some models (esp. gpt-oss) sometimes emit a tool call as plain CONTENT (a bare
`{"url": …}` / `{"query": …}`). We BUFFER any answer that begins with `{`, SALVAGE it into a real
tool call, and ALWAYS finish with a clean prose answer — so a raw JSON blob never reaches the user.
"""
import json
import re
import time

from . import config, providers, search, rerank, extract, sources, queryplan, verify
from brain import provider as _provider   # the ONE provider registry (stdlib-only)
from .prompt import (WEB_SYSTEM, FRAME_SYSTEM, READ_SELECT_SYSTEM, SYNTH_DATA_INSTRUCTION,
                     CITATION_INSTRUCTION, CONFLICT_INSTRUCTION, EVIDENCE_DISCIPLINE, PAGE_DISTILL_SYSTEM,
                     FACTCHECK_SYSTEM, WEB_SYNTH_SYSTEM, today_line, route_hint)


def _distill(wspec, objective, title, text):
    """Reason-in-Documents: a worker call keeps ONLY the spans of a page relevant to `objective`
    (verbatim facts/rows), or returns '' if the page is irrelevant. Denoises the dossier so more real
    sources fit + the answer isn't buried in boilerplate. Falls back to truncated raw text on error."""
    text = (text or "").strip()
    if not text or not config.DISTILL:
        return text[:config.DISTILL_MAX_CHARS]
    try:
        out = providers.complete_text(wspec, [
            {"role": "system", "content": PAGE_DISTILL_SYSTEM},
            {"role": "user", "content": f"OBJECTIVE: {objective}\n\nPAGE ({title}):\n{text[:config.DISTILL_MAX_CHARS]}\n\n"
                                        "Return the relevant findings (verbatim data), or exactly NONE."}])
        out = (out or "").strip()
        if not out or out.upper().startswith("NONE") or len(out) < 8:
            return ""                                  # irrelevant page → dropped from the dossier
        return out
    except Exception:                                  # noqa: BLE001 — never let distillation break the gather
        return text[:4000]


# ── conversation helpers ────────────────────────────────────────────────────────────────────
def _augment_system(msgs):
    """Append the web-tool instructions to the system message (or add one)."""
    out = [dict(m) for m in (msgs or [])]
    for m in out:
        if m.get("role") == "system":
            m["content"] = (m.get("content") or "") + WEB_SYSTEM
            return out
    return [{"role": "system", "content": WEB_SYSTEM.strip()}] + out


def _to_gemini(msgs):
    return providers.to_gemini(msgs)


def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except Exception:
        return {}


# ── leaked-tool-call salvage (the fix for the raw-JSON-answer bug) ───────────────────────────
def _is_jsonish(text):
    """True if `text` is JUST a JSON value (a leaked tool call), not real prose."""
    t = (text or "").strip()
    if not (t.startswith("{") or t.startswith("[")):
        return False
    try:
        json.loads(t)
        return True
    except Exception:
        return bool(re.match(r"^\{.*\}$", t, re.S)) and len(t) < 600


def _salvage_leaked(text):
    """A model sometimes prints a tool call as content. Turn that bare JSON back into a real
    tool call so we execute it instead of showing it. Returns [call] or None."""
    t = (text or "").strip()
    if not (t.startswith("{") and t.endswith("}")):
        return None
    try:
        obj = json.loads(t)
    except Exception:
        m = re.search(r"\{.*\}", t, re.S)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
        except Exception:
            return None
    if not isinstance(obj, dict):
        return None
    if isinstance(obj.get("url"), str):
        return [{"id": "salv_r", "name": "read_page", "arguments": json.dumps({"url": obj["url"]})}]
    if isinstance(obj.get("query"), str):
        args = {"query": obj["query"]}
        if obj.get("time_range") in ("day", "week", "month", "year"):
            args["time_range"] = obj["time_range"]
        return [{"id": "salv_s", "name": "web_search", "arguments": json.dumps(args)}]
    name = obj.get("name") or obj.get("tool") or obj.get("function")
    if name in ("web_search", "read_page"):
        a = obj.get("arguments") or obj.get("args") or obj.get("input") or obj.get("parameters") or {}
        if isinstance(a, str):
            try:
                a = json.loads(a)
            except Exception:
                a = {}
        return [{"id": "salv_n", "name": name, "arguments": json.dumps(a if isinstance(a, dict) else {})}]
    return None


def _emit_answer(text):
    """Stream a buffered answer out in small chunks so the frontend still types it out."""
    text = text or ""
    for i in range(0, len(text), 24):
        yield {"type": "content", "delta": text[i:i + 24]}


_SYNTH_NUDGE = (
    "Now write the FINAL answer for me: clear, comprehensive prose (use short sections or bullets "
    "if helpful) that DIRECTLY answers my question using what you found. Cite every web fact inline "
    "as [source title](https://url). If sources conflicted or were thin, say so and state your "
    "confidence. Do NOT output JSON and do NOT describe tool calls — just the answer.")


# ── tool result formatting (what the model sees) ──────────────────────────────────────────────
def _fmt_search(res):
    q = res.get("query", "")
    if not res.get("ok") or not res.get("results"):
        return (f"web_search({q!r}) returned no usable results "
                f"(error: {res.get('error')}). Do NOT fabricate — tell the user you couldn't find "
                f"reliable current information on this.")
    lines = [f"web_search results for {q!r} ({res['count']}):"]
    for i, r in enumerate(res["results"], 1):
        lines.append(f"[{i}] {r['title']} — {r['domain']}\n    {r['url']}\n    {r['snippet']}")
    lines.append("(To read a full page for more detail, call read_page(url).)")
    return "\n".join(lines)


def _date_line(res):
    """The one line that lets a model reason about staleness at all. Carries the CONFIDENCE and the
    SOURCE of the date, because an inferred date must not be trusted like a publisher-declared one
    (htmldate returned 2019-01-01 for a live 2026 docs page in testing). 'undated' is stated explicitly
    rather than left blank — silence reads as 'recent' to a model, which is exactly the failure where a
    fluctuating figure (a fuel surcharge, a price) gets quoted with no sense of its age."""
    d = res.get("date")
    if not d:
        return "[PUBLISHED: unknown — this page carries no machine-readable date; do NOT assume it is current]"
    conf = res.get("date_confidence") or "none"
    if conf == "high":
        return f"[PUBLISHED: {d} (publisher-declared, {res.get('date_source')})]"
    return f"[PUBLISHED: ~{d} (INFERRED, not publisher-declared — treat as approximate)]"


def _fmt_read(res):
    if not res.get("ok"):
        return (f"read_page({res.get('url')!r}) failed (error: {res.get('error')}). "
                f"Use the search snippet, or try a different source.")
    return f"Read {res['url']} — {res['title']}:\n{_date_line(res)}\n{res['text']}"


# ── execute one tool call, yielding its timeline step(s), returning the model-facing result ────
def _exec_tool(name, args, trace):
    """Generator: yields step events; the FINAL yield is ('__result__', result_string)."""
    if name == "web_search":
        q = (args.get("query") or "").strip()
        tr = args.get("time_range") if args.get("time_range") in ("day", "week", "month", "year") else None
        # web_query and web_sources share ONE title (per query) so the frontend's upsert-by-title
        # updates the SAME row from "searching…" to "found N sources" — the live Claude-style feel.
        key = f"Web search · {q[:64]}"
        yield {"type": "step", "step": {"kind": "web_query", "title": key,
                                        "detail": q, "query": q, "time_range": tr}}
        res = search.web_search(q, args.get("max_results"), tr)
        trace.append(("search", f"{q!r}->{res.get('count', 0)}"))
        yield {"type": "step", "step": {
            "kind": "web_sources", "title": key, "query": q, "count": res.get("count", 0),
            "sources": res.get("results", []), "error": res.get("error")}}
        yield ("__result__", _fmt_search(res))
        return
    if name == "read_page":
        url = (args.get("url") or "").strip()
        res = search.read_page(url)
        trace.append(("read", f"{res.get('domain', url)}->{'ok' if res.get('ok') else res.get('error')}"))
        yield {"type": "step", "step": {
            "kind": "web_read", "title": f"Reading {res.get('domain') or 'page'}",
            "detail": res.get("title") or url, "url": url, "domain": res.get("domain", ""),
            "favicon": res.get("favicon", ""), "read": bool(res.get("ok")), "error": res.get("error")}}
        yield ("__result__", _fmt_read(res))
        return
    yield ("__result__", f"Unknown tool {name!r}. Available: {providers.tool_names()}.")


# ── single-tier loop: the SELECTED model does the whole tool loop (used when the worker is off) ──
def _run_single(spec, msgs, trace):
    provider = (spec or {}).get("provider", "nvidia")
    if provider == "gemini":
        contents, system = _to_gemini(msgs)
        st = {"contents": contents, "system": system}
        gtools = providers.gemini_tools()

        def stream(tc):
            return providers.stream_turn_gemini(spec, st["contents"], st["system"], tools=gtools,
                                                mode=("NONE" if tc == "none" else "AUTO"))

        def record(calls, results):
            st["contents"].append({"role": "model", "parts": [
                {"functionCall": {"name": c["name"], "args": _parse_args(c["arguments"])}} for c in calls]})
            st["contents"].append({"role": "user", "parts": [
                {"functionResponse": {"name": c["name"], "response": {"result": r}}}
                for c, r in zip(calls, results)]})

        def nudge(text):
            st["contents"].append({"role": "user", "parts": [{"text": text}]})
    else:
        messages = list(msgs)
        ntools = providers.nvidia_tools()

        def stream(tc):
            return providers.stream_turn_nvidia(spec, messages, tools=ntools, tool_choice=tc)

        def record(calls, results):
            messages.append({"role": "assistant", "content": "", "tool_calls": [
                {"id": c["id"], "type": "function",
                 "function": {"name": c["name"], "arguments": c["arguments"]}} for c in calls]})
            for c, r in zip(calls, results):
                messages.append({"role": "tool", "tool_call_id": c["id"], "content": r})

        def nudge(text):
            messages.append({"role": "user", "content": text})

    for _turn in range(config.MAX_TURNS):
        calls, live, buf, first, suspect = None, [], [], None, False
        for kind, data in stream("auto"):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if first is None and data.strip():
                    first = data.lstrip()[0]
                    suspect = (first == "{")     # a leaked tool call begins with '{'
                if suspect:
                    buf.append(data)             # BUFFER — don't show suspect JSON live
                else:
                    live.append(data)
                    yield {"type": "content", "delta": data}   # stream real prose live
            elif kind == "tool_calls":
                calls = data
        buffered, streamed = "".join(buf).strip(), "".join(live).strip()
        if not calls and suspect and buffered:
            calls = _salvage_leaked(buffered)    # turn a leaked-JSON "answer" back into a tool call
        if calls:
            results = []
            for c in calls:
                res = ""
                for ev in _exec_tool(c["name"], _parse_args(c["arguments"]), trace):
                    if isinstance(ev, tuple) and ev[0] == "__result__":
                        res = ev[1]
                    else:
                        yield ev
                results.append(res)
                time.sleep(config.BURST_SLEEP)
            record(calls, results)
            continue
        final = streamed or buffered
        if final and not _is_jsonish(final):
            if suspect:                          # buffered prose was never streamed → emit now
                yield from _emit_answer(final)
            return
        break                                    # empty / leaked-JSON → guaranteed synthesis below

    # GUARANTEE a clean prose answer. Apply the SAME leaked-JSON guard here, and RETRY once if the
    # model returns EMPTY (reasoning ate the budget) — low reasoning_effort makes attempt 1 reliable.
    nudge(_SYNTH_NUDGE)
    answered = False
    for _attempt in range(2):
        sbuf, slive, sfirst, ssus = [], [], None, False
        for kind, data in stream("none"):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if sfirst is None and data.strip():
                    sfirst = data.lstrip()[0]
                    ssus = (sfirst == "{")
                if ssus:
                    sbuf.append(data)
                else:
                    slive.append(data)
                    yield {"type": "content", "delta": data}
        if "".join(slive).strip():
            answered = True
            break                                    # streamed real prose live
        buffered = "".join(sbuf).strip()
        if buffered and not _is_jsonish(buffered):
            yield from _emit_answer(buffered)
            answered = True
            break                                    # buffered prose (started with '{' but isn't JSON)
        nudge("Write the answer now in plain prose — be direct and use the data you already gathered. No JSON.")
    if not answered:
        yield from _emit_answer("Here's what I found from the sources below — I couldn't fully compose "
                                "it into a summary, but the key sources are listed.")


# ── provider-aware streaming for a tool-free ANSWER turn (the selected model) ───────────────────
def _synth_stream(spec, messages):
    prov = (spec or {}).get("provider")
    if prov == "gemini":
        contents, system = _to_gemini(messages)
        return providers.stream_turn_gemini(spec, contents, system, tools=None, mode="NONE")
    if prov == "mistral":
        return providers.stream_turn_mistral(spec, messages, tools=None, tool_choice="none")
    if prov == "openrouter":   # nemotron/gemma/laguna — else an openrouter id hits NVIDIA → 404 → no-data fallback
        # light=True → low reasoning so a heavy reasoner (nemotron) WRITES fast instead of thinking ~90s first
        return providers.stream_turn_openrouter(spec, messages, tools=None, tool_choice="none", light=True)
    if _provider.is_primary(prov):    # the PRIMARY gateway — same rationale as the openrouter branch above
        return providers.stream_turn_primary(spec, messages, tools=None, tool_choice="none", light=True)
    return providers.stream_turn_nvidia(spec, messages, tools=None, tool_choice="none")


def _stream_answer(spec, messages):
    """Stream a final prose answer from the SELECTED model (no tools). Buffers suspect-{…} output,
    retries once if empty, never lets raw JSON through."""
    msgs = [dict(m) for m in messages]
    answered = False
    for _attempt in range(2):
        sbuf, slive, sfirst, ssus = [], [], None, False
        for kind, data in _synth_stream(spec, msgs):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if sfirst is None and data.strip():
                    sfirst = data.lstrip()[0]
                    ssus = (sfirst == "{")
                if ssus:
                    sbuf.append(data)
                else:
                    slive.append(data)
                    yield {"type": "content", "delta": data}
        if "".join(slive).strip():
            answered = True
            break
        buffered = "".join(sbuf).strip()
        if buffered and not _is_jsonish(buffered):
            yield from _emit_answer(buffered)
            answered = True
            break
        msgs.append({"role": "user", "content": "Write the answer now in plain prose — be direct, "
                                                "use the data, cite sources, no JSON."})
    if not answered:
        yield from _emit_answer("Here's what I found from the sources below — I couldn't fully compose "
                                "it into a summary, but the key sources are listed.")


# ── two-tier: the WORKER (mistral) gathers evidence, the SELECTED model writes the answer ────────
# Questions ABOUT the assistant (its capabilities/tools) or explicit "don't search" instructions must
# NEVER trigger a web search — answer them directly. (NOT a request to search FOR something.)
_NO_SEARCH_RX = re.compile(
    r"\b(don'?t|do\s+not|dont)\s+(run|search|google|browse|do\s+(a\s+)?(web\s*)?search|actually\s+(run|search))\b"
    r"|\bjust\s+tell\b"
    r"|\bwhat\s+can\s+(you|u)\s+do\b|\bwho\s+are\s+(you|u)\b|\bwhat\s+are\s+(you|u)r\s+(capabilit|abilit|tool|feature)"
    r"|\b(do|does)\s+(you|u)\s+have\b[^?]{0,40}\b(abilit\w*|capab\w*|access|feature|web\s*search|tool)"
    r"|\bare\s+(you|u)\s+(able|capable)\b",
    re.I)


def _convo_context(msgs, max_turns=8, max_chars=8000, per_turn=2600):
    """Recent conversation as plain text so the planner can DECONTEXTUALIZE a follow-up — resolve
    'his/her/their/it/that/those/more of …' in the latest message to the ACTUAL subject discussed.
    A referent ('that MEM duke', 'his instagram') often points at a DETAIL that sits DEEP in (even at
    the END of) the prior answer — a tight 600-ch HEAD-only cap dropped it, so the frame lost the subject
    and searched a generic topic ('Duke MEM program' instead of 'Jay Patil Duke MEM'). So we keep a big
    budget AND, when a turn overflows, keep its HEAD + TAIL (a concluding note survives), not just the head."""
    def _clip(txt, n):
        if len(txt) <= n:
            return txt
        head = int(n * 0.6)
        return txt[:head].rstrip() + " … " + txt[-(n - head - 3):].lstrip()
    turns = [m for m in (msgs or []) if m.get("role") in ("user", "assistant") and (m.get("content") or "").strip()]
    turns = turns[-(max_turns + 1):-1]      # exclude the latest message itself
    lines = []
    for m in turns:
        who = "User" if m["role"] == "user" else "Assistant"
        txt = re.sub(r"\s+", " ", m["content"]).strip()
        lines.append(f"{who}: {_clip(txt, per_turn)}")
    return ("\n".join(lines))[-max_chars:]


def _frame_search_queries(wspec, query, context="", force_search=False):
    """ONE worker call: decide whether a web search is needed + frame the queries. DECONTEXTUALIZES a
    follow-up against `context` (resolves pronouns to the real subject) so 'his more posts' searches
    'Jay Patil the VC's posts', NEVER 'his posts'. LLM decides HOW MANY (1 simple … N broad).

    force_search: the ROUTER already decided this turn is `web`, so the search is AUTHORITATIVE — never
    let the meta/capability regex veto it, and ALWAYS seed at least one query (even a 1-2 word subject)."""
    if not force_search and _NO_SEARCH_RX.search(query or ""):
        return []                                           # meta/capability/self or explicit "don't search"
    user = today_line() + "\n\n"
    if context:
        user += ("CONVERSATION SO FAR (use it to RESOLVE every pronoun/referent in the latest message "
                 "to the explicit subject — name that subject in EVERY query, never a pronoun):\n"
                 + context + "\n\n")
    user += "LATEST MESSAGE: " + (query or "")
    try:
        out = providers.complete_text(wspec, [{"role": "system", "content": FRAME_SYSTEM},
                                              {"role": "user", "content": user}],
                                      effort=config.DECISION_EFFORT)
        m = re.search(r"\{.*\}", out or "", re.S)
        data = json.loads(m.group(0)) if m else {}
        qs = [str(q).strip() for q in (data.get("queries") or []) if str(q).strip()][:config.REGULAR_MAX_QUERIES]
        # The worker (free-tier mistral) can return an EMPTY/garbled response when rate-limited → no
        # queries → the search silently never runs. But the ROUTER already decided a web search IS
        # needed here, so NEVER skip it: fall back to searching the user's raw query (SearXNG works).
        # When force_search (router said web), seed even a 1-2 word subject ('Claude pricing').
        if not qs and (force_search or len((query or "").split()) >= 3):
            return [query] if (query or "").strip() else []
        return qs
    except Exception:                                       # noqa: BLE001 — on a worker error, search the raw query
        return [query] if (force_search or len((query or "").split()) >= 3) and (query or "").strip() else []


def _pick_read(sources, k):
    """FALLBACK only: top-k unique-domain sources in rank order (used when the LLM selector errs)."""
    seen_dom, seen_url, out = set(), set(), []
    for s in sources:
        u, d = s.get("url"), s.get("domain") or s.get("url")
        if not u or u in seen_url or d in seen_dom:
            continue
        seen_url.add(u); seen_dom.add(d); out.append(s)
        if len(out) >= k:
            break
    return out


def _select_reads(wspec, query, results):
    """AGENTIC read-selection: the worker LLM picks WHICH gathered results are worth reading in full —
    by RELEVANCE to the question, not by rank — and decides whether the evidence is enough or a
    follow-up search round is needed. Returns (picks, enough, more_queries). This is the fix for the
    'shallow' search: it reads the page that actually answers the question (e.g. the profile that names
    the right person/role), not the first few domains that happened to rank. Falls back to top-domain
    picks if the worker errs, so the search always reads SOMETHING."""
    if not results:
        return [], True, []
    listing = "\n".join(
        f"[{i}] {r.get('title', '')} — {r.get('domain', '')}\n    {(r.get('snippet') or '')[:240]}"
        for i, r in enumerate(results))
    try:
        out = providers.complete_text(wspec, [
            {"role": "system", "content": READ_SELECT_SYSTEM},
            {"role": "user", "content": f"{today_line()}\n\nQUESTION: {query}\n\n"
                                        f"SEARCH RESULTS:\n{listing}\n\nReturn the JSON."}],
            effort=config.DECISION_EFFORT)
        m = re.search(r"\{.*\}", out or "", re.S)
        d = json.loads(m.group(0)) if m else {}
        idxs = [int(i) for i in (d.get("read") or [])
                if str(i).strip().lstrip("-").isdigit()]
        picks = [results[i] for i in idxs if 0 <= i < len(results)]
        enough = bool(d.get("enough", True))
        more = [str(q).strip() for q in (d.get("more_queries") or []) if str(q).strip()][:config.REGULAR_MAX_QUERIES]
        # Return the LLM's GENEROUS, RELEVANCE-RANKED candidate list (it's prompted to return many
        # on-target candidates best-first). The gatherer reads DOWN this list until it hits
        # REGULAR_READ_N *successful* reads, skipping blocked pages (LinkedIn 999, login walls). We do
        # NOT pad it with arbitrary domain-order picks — that pulled in WRONG-person/off-target pages
        # and made the dossier noisy. Only fall back to domain-order if the LLM returned nothing.
        pool = config.READ_POOL
        if not picks:                                          # LLM returned nothing usable → safe fallback
            picks = _pick_read(results, config.REGULAR_READ_N)
        return picks[:pool], enough, more
    except Exception:                                          # noqa: BLE001 — never break the gather on a worker error
        return _pick_read(results, config.REGULAR_READ_N), True, []


def _safe_read(url):
    """read_page is meant to never raise, but wrap it so one page can NEVER break the (now concurrent)
    gather."""
    try:
        return search.read_page(url)
    except Exception as e:                                     # noqa: BLE001
        return {"ok": False, "url": url, "error": f"{type(e).__name__}: {str(e)[:100]}"}


class _OutboundBudget:
    """Per-turn cap on outbound page READS (F113): a distinct-URL ceiling + a per-host ceiling, so one
    web turn can't be abused as an origin-hiding proxy or a single-victim request amplifier. Reads are
    SHORT-CIRCUITED (never issued) once a cap is hit — the per-domain cap SKIPS that candidate, the
    per-turn cap STOPS the gather. One instance per `_gather` call = one turn's budget. Any cap ≤ 0 (or
    the whole feature disabled) makes it a no-op. NOTE: this bounds only the web-agent gather; the global
    RPS ceiling + the deep-lane/subprocess budget are enforced at the shared read_page choke point (see
    cross_file_needs)."""
    def __init__(self):
        self.enabled = bool(config.OUTBOUND_BUDGET_ENABLED)
        self.max_reads = int(config.OUTBOUND_MAX_READS_PER_TURN or 0)
        self.max_per_domain = int(config.OUTBOUND_MAX_PER_DOMAIN or 0)
        self.reads = 0
        self.per_domain = {}

    def exhausted(self):
        """The per-turn distinct-URL ceiling is reached → stop selecting/reading entirely."""
        return self.enabled and self.max_reads > 0 and self.reads >= self.max_reads

    def take(self, url):
        """Reserve budget for ONE read of `url`. Returns True (and charges it) if allowed; False to SKIP
        this url without fetching (per-turn or per-domain cap) — the caller moves to the next candidate."""
        if not self.enabled:
            return True
        if self.max_reads > 0 and self.reads >= self.max_reads:
            return False
        dom = search.domain_of(url) or url
        if self.max_per_domain > 0 and self.per_domain.get(dom, 0) >= self.max_per_domain:
            return False
        self.reads += 1
        self.per_domain[dom] = self.per_domain.get(dom, 0) + 1
        return True


def _gather(wspec, msgs, trace, dossier, force_search=False):
    """AGENTIC gather (Claude/GPT-style), the fix for shallow search. The worker LLM decides HOW MANY
    queries the question needs, then — given the results — SELECTS the most relevant pages to read (by
    relevance, not rank), reads them CONCURRENTLY, and decides whether to dig ANOTHER round. Yields the
    live timeline (query → sources → reads). Empty dossier = no web search was needed.

    force_search: when the chat router routed this turn to `web`, the search is AUTHORITATIVE — frame
    always seeds a query (never vetoed by the meta-regex or a rate-limited empty frame)."""
    from concurrent.futures import ThreadPoolExecutor, as_completed
    query = next((m["content"] for m in reversed(msgs) if m.get("role") == "user"), "")
    context = _convo_context(msgs)                           # so the planner resolves 'his/that/those' → real subject
    dspec = providers.decision_spec()                        # stronger model for plan/select; bulk stays on worker
    queries = _frame_search_queries(dspec, query, context, force_search)   # LLM decides the count (1..N), decontextualized
    if not queries:
        return                                              # greeting / own-data / capability → no search
    # SEARCH BUDGET + QUERY SHAPING (queryplan). The LLM proposes; this bounds. Two measured reasons:
    # citation fact-check accuracy falls ~42% as tool calls scale 2→150 while link-validity stays >92%
    # (the citations keep LOOKING right), and the old caps were PER ROUND — REGULAR_MAX_QUERIES=8 across
    # WEB_MAX_ROUNDS=2 is a 16-search turn against 5 reads/round. `plan` caps TOTAL searches and sets
    # reads at or above searches, because the failure being fixed is breadth substituting for depth.
    plan = queryplan.plan(query, context, force_search)
    q_kind = sources.claim_kind(query)
    queries, shape_notes = queryplan.apply(queries, query, plan)
    if shape_notes:
        trace.append(("queryplan", f"{plan.label}: " + "; ".join(shape_notes[:3])))
    yield {"type": "step", "step": {"kind": "plan", "title": f"Research plan · {plan.label}",
                                    "detail": f"{plan.why} — up to {plan.max_queries} searches, "
                                              f"~{plan.target_reads} pages read in full",
                                    "budget": plan.as_dict(), "claim_kind": q_kind}}
    all_results, by_url, read_urls = [], {}, set()
    read_pages = []                                         # successfully-read pages → verify.assess
    budget = _OutboundBudget()                              # per-turn outbound-read cap (F113): bound how many
    #                                                         distinct URLs / per-host fetches this turn can drive
    rounds = max(1, min(plan.max_rounds, config.WEB_MAX_ROUNDS))
    searches_used = 0
    for rnd in range(rounds):
        # TOTAL-search ceiling, enforced ACROSS rounds. A per-round cap silently multiplies by the
        # round count, which is how "8 queries" became sixteen searches.
        room = max(0, plan.max_queries - searches_used)
        if room <= 0:
            trace.append(("budget", f"search-cap {plan.max_queries} reached"))
            break
        if len(queries) > room:
            queries = queries[:room]
        searches_used += len(queries)
        # SEARCH this round's MULTI-LANE queries IN PARALLEL — the lanes are independent, so wall-clock =
        # the SLOWEST single search, not the SUM. Emit every query step up front (Claude-style "searching N
        # things at once"), run them concurrently, then stream each lane's sources as it lands. RRF fusion
        # is order-independent, so completion-order collection is safe.
        round_lists = []
        for q in queries:
            yield {"type": "step", "step": {"kind": "web_query", "title": f"Web search · {q[:64]}", "detail": q, "query": q}}
        with ThreadPoolExecutor(max_workers=max(1, min(len(queries), config.SEARCH_CONCURRENCY))) as ex:
            futs = {ex.submit(search.web_search, q, config.MAX_RESULTS): q for q in queries}
            for fut in as_completed(futs):
                q = futs[fut]
                try:
                    res = fut.result()
                except Exception as e:                          # noqa: BLE001 — one lane failing never sinks the round
                    res = {"results": [], "count": 0, "error": f"{type(e).__name__}"}
                trace.append(("search", f"{q[:40]!r}->{res.get('count', 0)}"))
                yield {"type": "step", "step": {"kind": "web_sources", "title": f"Web search · {q[:64]}", "query": q,
                                                "count": res.get("count", 0), "sources": res.get("results", []),
                                                "error": res.get("error")}}
                round_lists.append(res.get("results", []))
                dossier.append(_fmt_search(res))
        # RRF-FUSE the lanes → an AGREEMENT-RANKED pool (a URL found across many angles floats up), then
        # merge into the candidate pool in fused order so _select_reads sees corroborated pages first.
        fused = search.rrf_fuse(round_lists, config.RRF_K) if config.RRF_FUSE else [s for lst in round_lists for s in lst]
        for s in fused:
            u = s.get("url")
            if u and u not in by_url:
                by_url[u] = s; all_results.append(s)
        # SELECT a ranked CANDIDATE POOL worth reading (LLM, by relevance) + whether another round is needed.
        # NEURAL RERANK first: a cross-encoder (bge-reranker-v2-m3) scores each candidate's true relevance to
        # the query so the LLM selector — and the read budget — see the most relevant pages, not just the
        # most keyword-/agreement-ranked. Fail-open (degrades to RRF order). The precision lever Perplexity uses.
        unread = [r for r in all_results if r.get("url") and r["url"] not in read_urls]
        unread = rerank.rerank(query, unread, top_k=config.RERANK_POOL)
        # AUTHORITY-AWARE ORDERING. The cross-encoder ranks TOPICAL RELEVANCE, and a content farm's
        # entire business is matching the query text — MEASURED on the real pool for "cheapest
        # shipping carrier …" the reranker's top-10 was 8 content farms and 0 primary sources. So
        # blend in an authority prior and enforce a hard first-party floor. Measured over 5 live
        # queries: authoritative sources in the top-5 went 4 -> 13 and first-party 4 -> 11, with
        # farms unchanged (this re-orders what exists; it cannot create a source retrieval missed).
        if config.AUTHORITY_ENABLED:
            unread = sources.blend_rank(unread, query, kind=q_kind)
        candidates, enough, more = _select_reads(dspec, query, unread)
        candidates = [c for c in candidates if c.get("url") and c["url"] not in read_urls]
        # RE-ORDER the LLM's picks by authority. The selector filters for on-topic-ness (which it is
        # good at) but returns them in ITS order, and the read budget is spent top-down — so without
        # this the guarantee above is discarded at the last step. Composition is deliberate: the model
        # decides what is RELEVANT, this decides what gets READ FIRST.
        if config.AUTHORITY_ENABLED and candidates:
            candidates = sources.blend_rank(candidates, query, kind=q_kind)
        # READ DOWN the candidate list until we hit REGULAR_READ_N *successful* reads — a blocked page
        # (LinkedIn 999, login wall) does NOT count and does NOT stop us; we just read the next
        # candidate. Read in CONCURRENT batches (optimize wall-clock). This is the root fix for shallow
        # results: the best pages often block scrapers, so we must read PAST them, not give up.
        target = max(1, plan.target_reads)
        batch = max(1, config.READ_CONCURRENCY)
        got, ci = 0, 0
        while ci < len(candidates) and got < target and not budget.exhausted():
            # BUDGET-GATE the batch BEFORE issuing any fetch: charge each read against the per-turn
            # distinct-URL + per-domain ceilings and SHORT-CIRCUIT rather than fetching once a cap is hit
            # (F113) — a per-domain cap SKIPS that candidate, the per-turn cap stops the gather.
            chunk = []
            while ci < len(candidates) and len(chunk) < batch and not budget.exhausted():
                src = candidates[ci]; ci += 1
                if budget.take(src["url"]):
                    chunk.append(src)                       # else: per-domain cap → skip, try next candidate
            if not chunk:
                break
            for src in chunk:
                read_urls.add(src["url"])
                yield {"type": "step", "step": {"kind": "web_read", "title": f"Reading {src.get('domain') or 'page'}",
                                                "detail": src.get("title", ""), "url": src["url"],
                                                "domain": src.get("domain", ""), "favicon": src.get("favicon", "")}}
            with ThreadPoolExecutor(max_workers=min(len(chunk), batch)) as ex:
                pages = list(ex.map(lambda s: (s, _safe_read(s["url"])), chunk))
            # EXTRACT-AND-STORE (no per-page LLM): a "read" now just EXTRACTS the page's readable text and
            # STORES it RAW in the dossier — every successfully-read page is kept in full. After ALL reads
            # finish, the SINGLE final synth LLM gets the WHOLE dossier at once and drafts the cited answer.
            # This removes the per-page distill worker call (N LLM calls/turn → 0): faster, and the answer no
            # longer depends on the worker model. Pages are already reader-cleaned + capped at READ_MAX_CHARS,
            # so "raw" = clean readable text (not HTML soup); a per-page cap keeps the combined dossier sane.
            for src, pg in pages:
                if pg.get("ok"):
                    body = (pg.get("text") or "").strip()
                    # A CONTENT-FREE READ IS NOT A SUCCESSFUL READ. `got` is the counter that decides
                    # when we stop reading, and incrementing it before checking the body meant a page
                    # that returned ok=True with zero extractable text (measured 6.7% of reads — e.g.
                    # tiktok.com returning 0 chars) consumed one of the REGULAR_READ_N evidence slots
                    # and pushed a real source out. Count it only if it actually carried something.
                    if body:
                        got += 1
                        trace.append(("read", f"{src.get('domain', '')}({pg.get('via', '')})"))
                        body = extract.clip_head_tail(body, config.RAW_PAGE_MAX_CHARS)
                        # Keep the FULL text for verification (conflict detection needs the whole
                        # page, and a disclaimer usually sits below the point a summary would stop).
                        read_pages.append({"url": pg["url"], "title": pg.get("title", ""),
                                           "text": body, "date": pg.get("date"),
                                           "authority": src.get("authority"),
                                           "authority_tier": src.get("authority_tier")})
                        dossier.append(f"PAGE {pg['url']} ({pg.get('title', '')}):\n"
                                       f"{_date_line(pg)}\n{body}")
                    else:                               # read OK but no extractable body → keep the snippet
                        trace.append(("read-empty", src.get("domain", "")))
                        dossier.append(f"PAGE {pg['url']} ({pg.get('title', '')}): (no extractable page text) "
                                       f"search snippet: {src.get('snippet', '')}")
                else:
                    trace.append(("read-fail", src.get("domain", "")))
                    dossier.append(f"PAGE {src['url']} ({src.get('title', '')}): COULD NOT BE READ — "
                                   f"{pg.get('error')}. Only this source's search snippet is available: "
                                   f"{src.get('snippet', '')}")
        # ITERATE only if the LLM wants more AND has a genuinely new angle AND rounds remain AND the
        # per-turn outbound-read budget isn't spent (no point searching a round we can't read).
        if budget.exhausted():
            trace.append(("budget", f"read-cap {budget.max_reads}"))
            break
        if enough or not more or rnd >= rounds - 1:
            break
        trace.append(("round", f"{rnd + 2}:{len(more)}q"))
        queries = more

    # ── VERIFY the gathered evidence before the model ever sees it ────────────────────────────
    # Two things the lane could not previously do, both straight from the post-mortem: notice that a
    # page describes its own figures as modelled/estimated ("I read that sentence and did exactly the
    # opposite"), and notice that two sources disagree ("I never use tool outputs to challenge other
    # tool outputs"). Published measurement puts the cost of the second at 82.9-97.6% correct on a
    # single passage vs 2.1-10% on two contradictory ones with a naive prompt — and most of that loss
    # is recovered simply by TELLING the model the conflict is there. So the findings are written into
    # the dossier as prose, not just attached to a dict the model never reads.
    if config.VERIFY_ENABLED and read_pages:
        read_pages, conflict_list, notes = verify.assess(read_pages)
        if conflict_list:
            trace.append(("conflict", f"{len(conflict_list)} numeric disagreement(s)"))
            yield {"type": "step", "step": {
                "kind": "web_conflict", "title": f"Sources disagree · {len(conflict_list)}",
                "detail": "; ".join(f"{c['a']['span']} vs {c['b']['span']} on {c['about']}"
                                    for c in conflict_list[:3]),
                "conflicts": [{"about": c["about"], "a": {"value": c["a"]["span"], "url": c["a"]["url"],
                                                          "tier": c["a"].get("tier")},
                               "b": {"value": c["b"]["span"], "url": c["b"]["url"],
                                     "tier": c["b"].get("tier")}} for c in conflict_list]}}
        hedged = [p for p in read_pages if not p.get("figures_authoritative", True)]
        if hedged:
            trace.append(("provenance", f"{len(hedged)} page(s) publish modelled/estimated figures"))
        if notes:
            dossier.append(notes)                            # kept by _synth_messages, placed FIRST


# CLOSED-SET, URL-KEYED CITATIONS — the citation set is ONLY the pages we actually READ (the dossier's
# "PAGE {url} ({title}):" entries; failed reads carry "COULD NOT BE READ" and are excluded). The model
# is given those pages NUMBERED and told to cite [n]; the footer is built from the same numbered set,
# so a number always maps to a real read URL and the model can't invent a link or cite an unread page.
_PAGE_RX = re.compile(r"^PAGE (\S+) \(([^\n]*?)\):", re.S)


def _read_pages(dossier):
    """Ordered, de-duplicated list of pages SUCCESSFULLY read → the closed citation set: [{url,title}]."""
    out, seen = [], set()
    for d in dossier or []:
        if not isinstance(d, str) or not d.startswith("PAGE ") or "COULD NOT BE READ" in d[:160]:
            continue
        m = _PAGE_RX.match(d)
        if not m:
            continue
        url, title = m.group(1).strip(), m.group(2).strip()
        if url and url not in seen:
            seen.add(url)
            out.append({"url": url, "title": title})
    return out


def _dossier_pages(dossier):
    """The read pages as {url, text} — the evidence set an answer's figures must be checkable against.
    `_read_pages` returns only url+title (it builds the citation set); the precision check needs the
    BODY, so it is parsed from the same dossier entries rather than threaded out of `_gather`."""
    out = []
    for d in dossier or []:
        if not (isinstance(d, str) and d.startswith("PAGE ")) or "COULD NOT BE READ" in d[:160]:
            continue
        m = _PAGE_RX.match(d)
        if not m:
            continue
        body = d.split(":", 1)[1] if ":" in d else ""
        out.append({"url": m.group(1).strip(), "text": body})
    return out


def _cited_footer(reads, answer):
    """Sources footer keyed to the CLOSED read-page set. Numbers stay aligned with the [n] the model
    already streamed (we can't rewrite streamed text), so we list the closed set 1..N (gap-free). Any
    [n] outside 1..N is a grounding error (counted by _grounding_errors, flagged in fact-check).
    Returns the footer string, or None if nothing was read (→ caller keeps the seen-sources footer)."""
    if not reads:
        return None
    foot = ["\n\n**Sources**"]
    for i, r in enumerate(reads, 1):
        foot.append(f"{i}. [{r['title'] or r['url']}]({r['url']})")
    return "\n".join(foot)


def _grounding_errors(reads, answer):
    """Out-of-range citation numbers the model emitted (cited [n] with n > #read-pages) — these are
    fabricated/ungrounded citations the closed set should never have allowed."""
    n = len(reads or [])
    bad = sorted({int(x) for x in re.findall(r"\[(\d{1,3})\]", answer or "") if int(x) > n or int(x) < 1})
    return bad


def _synth_messages(msgs, dossier, reads=None):
    """Base conversation + gathered evidence + answer rules. When pages were READ, append a NUMBERED
    SOURCES list (the closed citation set) and the [n]-only citation rule so the model can't cite an
    invented URL or an unread page."""
    if reads is None:
        reads = _read_pages(dossier)
    # SYNTH DATA = ONLY the read-page entries. The raw search-result lists (_fmt_search) carry their OWN
    # [1]..[10] numbering, which collides with the read-page NUMBERED SOURCES [1..N] below and makes the model
    # cite a search-result number OUTSIDE the closed read set (the ungrounded-[n] bug). Strip them here, and
    # number each citable read [n] so the inline [n] anchors to the exact content block. Failed-read entries
    # ('PAGE … COULD NOT BE READ … snippet:') survive as (uncitable) context. _factcheck keeps the FULL dossier.
    _url_n = {r["url"]: i + 1 for i, r in enumerate(reads)}
    _pages, _quality = [], []
    for _d in dossier:
        if not isinstance(_d, str):
            continue
        # The EVIDENCE QUALITY block (verify.evidence_notes) is not a page and must never be given a
        # citation number — but it also must not be filtered out with the raw search listings. It is
        # hoisted to the FRONT so the model reads "these two sources disagree" BEFORE the eight pages
        # it would otherwise skim, which is the whole point of detecting the conflict.
        if _d.lstrip().startswith("[EVIDENCE QUALITY"):
            _quality.append(_d)
            continue
        if not _d.startswith("PAGE "):
            continue
        _m = _PAGE_RX.match(_d)
        _n = _url_n.get(_m.group(1).strip()) if _m else None
        _pages.append(f"[{_n}] {_d}" if _n else _d)
    data = ("\n\n---\n\n".join(_pages or [d for d in dossier if isinstance(d, str)]))[:config.DOSSIER_MAX_CHARS]
    if _quality:
        data = "\n".join(_quality) + "\n\n---\n\n" + data
    cite = ""
    if reads:
        # the model keeps its normal INLINE [n] citations in the body; only the appended end-of-answer
        # Sources LIST is dropped (gated on ANSWER_SOURCES below) — the UI widget shows the sources.
        srcblock = "\n".join(f"[{i + 1}] {(r['title'] or r['url'])} — {r['url']}" for i, r in enumerate(reads))
        cite = ("\n\n" + CITATION_INSTRUCTION + EVIDENCE_DISCIPLINE
                + "\n\nNUMBERED SOURCES (the ONLY pages you may cite, as [n]):\n" + srcblock)
    # The conflict contract ships ONLY when the deterministic checker actually found something.
    # WikiContradict measured that a standing "look for contradictions" instruction makes models
    # report contradictions in conflict-FREE contexts, so the instruction is bound to a specific,
    # already-detected finding rather than left running on every turn.
    if _quality:
        cite += CONFLICT_INSTRUCTION
    out = [dict(m) for m in (msgs or [])]
    # REPLACE the system prompt for the web-synth turn (do NOT just append an override). The app's
    # CHAT_SYSTEM_PROMPT tells the model to answer 'general/public knowledge' from its OWN training — and a
    # stale/weak model LATCHES onto that clause, ignores the gathered dossier, and DENIES a real 2026 thing
    # exists ("as of my last update… no GPT-5.6 / Opus 4.8 exists"). Appending a counter-instruction wasn't
    # enough (the model still quoted the 'own knowledge' clause in its reasoning). So we DROP every inherited
    # system message and install ONE conflict-free grounding mandate (WEB_SYNTH_SYSTEM) — no 'own knowledge'
    # escape hatch for the model to take. The conversation's USER/ASSISTANT turns are kept (context).
    out = [m for m in out if m.get("role") != "system"]
    out.insert(0, {"role": "system", "content": WEB_SYNTH_SYSTEM})
    no_tools = ("\n\nYou have NO tools here — the search is already DONE and the results are below. "
                "Answer the user's request DIRECTLY from this data. NEVER write a tool call (no "
                "'read_page(...)', no '<tool_call>', no 'let me fetch/open/read…') and NEVER say you "
                "'cannot browse / cannot access the web' — the browsing already happened; just use the "
                "data. If the data genuinely lacks something, say what's missing in one line, then give "
                "what you DO have.")
    for m in reversed(out):
        if m.get("role") == "user":
            m["content"] = (m["content"] + "\n\n" + today_line() + "\n\n"
                            + SYNTH_DATA_INSTRUCTION + no_tools + "\n\n" + data + cite)
            break
    return out


def _factcheck(wspec, query, dossier, answer):
    """Verify the drafted answer against the gathered sources (worker call). Returns a short list of
    issues (unsupported claims + overcautious hedges contradicted by the sources); [] if clean."""
    if not (config.FACTCHECK and answer.strip() and dossier):
        return []
    # Cap the dossier sent to the WORKER fact-checker separately (smaller than the synth cap): raw pages
    # are big, and the worker model may be smaller than the selected synth model — this keeps fact-check
    # fast + within the worker window (covers a typical full read set; trims only very large multi-round runs).
    data = ("\n\n---\n\n".join(dossier))[:config.FACTCHECK_DOSSIER_MAX_CHARS]
    user = (f"{today_line()}\n\nQUESTION: {query}\n\nSOURCES:\n{data}\n\nANSWER:\n{answer[:6000]}\n\n"
            "Return the JSON.")
    try:
        out = providers.complete_text(wspec, [{"role": "system", "content": FACTCHECK_SYSTEM},
                                              {"role": "user", "content": user}])
        m = re.search(r"\{.*\}", out or "", re.S)
        d = json.loads(m.group(0)) if m else {}
        issues = [str(x).strip() for x in (d.get("unsupported") or []) if str(x).strip()]
        issues += [str(x).strip() for x in (d.get("overcautious") or []) if str(x).strip()]
        return issues[:5]
    except Exception:                                       # noqa: BLE001
        return []


def _fallback_spec(spec):
    """A RELIABLE synth model to retry on when the SELECTED model errors or returns empty (rate-limit,
    reasoning-only, etc.). Prefer NVIDIA gpt-oss (decision_spec — the always-on infra key); only if that
    IS the selected model do we fall to the worker. Never re-runs the model that just failed when an
    alternative exists — this is what stops a rate-limited OpenRouter pick + a dead Mistral worker from
    falling through to a no-web-data answer."""
    ds = providers.decision_spec()
    sp = spec or {}
    if sp.get("id") != ds.get("id") or sp.get("provider") != ds.get("provider"):
        return ds
    return providers.worker_spec()


def _run_two_tier(spec, msgs, trace, force_search=False):
    wspec = providers.worker_spec()
    dossier = []
    yield from _gather(wspec, msgs, trace, dossier, force_search)
    if not dossier:                                # nothing to search (greeting / own-data) → answer normally
        yield from _stream_answer(spec, msgs)
        return
    # SELECTED model synthesizes from the gathered evidence. A slow model (e.g. heavy-thinking
    # minimax) can read-time-out its synthesis stream AFTER the gather already succeeded — that used
    # to crash the whole web turn (it looked like it "stopped" at the last page read). Now: if the
    # selected model errors BEFORE producing any answer text, retry synthesis on the FAST WORKER model
    # over the SAME evidence, so the web answer still lands and the search is never broken.
    reads = _read_pages(dossier)                                # the CLOSED citation set (pages actually read)
    if reads:                                                   # hand the UI the ORDERED citation set so it can
        yield {"type": "citations", "citations": [              # render lean inline source chips ([n] → site name),
            {"n": i + 1, "title": r.get("title") or r["url"], "url": r["url"],   # Grok-style, instead of raw [n].
             "domain": search.domain_of(r["url"]), "favicon": search.favicon_for(r["url"])}
            for i, r in enumerate(reads)]}
    synth_msgs = _synth_messages(msgs, dossier, reads)
    answer_parts = []
    try:
        for ev in _stream_answer(spec, synth_msgs):
            if ev.get("type") == "content" and ev.get("delta"):
                answer_parts.append(ev["delta"])
            yield ev
    except Exception as e:                                       # noqa: BLE001 — selected model died mid-synthesis
        if answer_parts:                                        # already streamed some answer → keep it, note the cut
            print(f"[webtool] synthesis cut short: {type(e).__name__}: {e}", flush=True)  # full detail → server log only
            yield {"type": "content", "delta": "\n\n_(synthesis was cut short, please retry.)_"}  # generic → client
        else:                                                   # nothing yet → fall back to a RELIABLE model
            trace.append(("synth-fallback", type(e).__name__))
            for ev in _stream_answer(_fallback_spec(spec), synth_msgs):
                if ev.get("type") == "content" and ev.get("delta"):
                    answer_parts.append(ev["delta"])
                yield ev
    # EMPTY-but-NO-ERROR: the selected model can finish a stream having emitted ONLY hidden reasoning and
    # zero answer text (non-deterministic), OR a free-tier model can return empty when rate-limited. The
    # gather SUCCEEDED (sources were read), so we must NEVER ship a blank web answer — re-synthesize over
    # the SAME evidence on a RELIABLE fallback model (NVIDIA gpt-oss, not the worker, since the worker may
    # be a down/expired-key Mistral — that's why a rate-limited OpenRouter pick used to fall through to a
    # no-web-data answer).
    if not "".join(answer_parts).strip():
        trace.append(("synth-empty-fallback", "reliable"))
        for ev in _stream_answer(_fallback_spec(spec), synth_msgs):
            if ev.get("type") == "content" and ev.get("delta"):
                answer_parts.append(ev["delta"])
            yield ev
    answer = "".join(answer_parts)
    # FACT-CHECK the drafted answer against the gathered sources (worker); flag anything unsupported.
    # GROUNDING: a cited [n] outside the closed read-set is a fabricated citation — flag it too.
    query = next((m["content"] for m in reversed(msgs) if m.get("role") == "user"), "")
    issues = _factcheck(wspec, query, dossier, answer)
    bad = _grounding_errors(reads, answer)
    # UNSUPPORTED PRECISION — a figure the ANSWER states that appears in NO page it read. Deterministic
    # (no model call). Reported as "show the arithmetic or name the assumption", NOT as "this is wrong":
    # a legitimately DERIVED number is also absent from every source, and the defect being fixed is
    # unexplained precision, which covers both a fabrication and an unexplained derivation.
    try:
        if config.VERIFY_ENABLED:
            _unsup = verify.unsupported_numbers(answer, _dossier_pages(dossier))
            if _unsup:
                trace.append(("precision", f"{len(_unsup)} unsourced figure(s)"))
                issues = ([f"figure {u['span']} appears in no source read — show the arithmetic or "
                           f"name the assumption behind it" for u in _unsup[:3]] + issues)[:5]
    except Exception:                                        # noqa: BLE001
        pass
    if bad:
        trace.append(("grounding", f"{len(bad)} bad cites"))
        issues = (["ungrounded citation " + ", ".join(f"[{n}]" for n in bad) + " — no such source in the read set"]
                  + issues)[:5]
    if issues:
        trace.append(("factcheck", f"{len(issues)} flagged"))
        yield {"type": "step", "step": {"kind": "web_factcheck", "title": "Fact-check",
                                        "detail": "; ".join(issues), "issues": issues}}
        yield from _emit_answer("\n\n> ⚠️ **Fact-check:** double-check these (not fully supported by "
                                "the gathered sources): " + "; ".join(issues))
    # CLOSED-SET, URL-KEYED Sources footer (built from the pages actually READ). Replaces the
    # seen-in-search footer so every [n] in the answer maps to a real read URL; signal the caller to
    # skip its own footer. When nothing was read, leave footer=None → the caller's seen-footer stands.
    # Gated on ANSWER_SOURCES (default OFF): the UI sources widget already lists every source.
    if config.ANSWER_SOURCES:
        footer = _cited_footer(reads, answer)
        if footer:
            yield from _emit_answer(footer)
            yield {"type": "__no_seen_footer__"}


def _run(spec, msgs, trace, force_search=False):
    """Worker tier (mistral gather → selected-model answer) when enabled; else the single-tier loop."""
    if config.use_worker():
        yield from _run_two_tier(spec, msgs, trace, force_search)
    else:
        yield from _run_single(spec, msgs, trace)


# ── public entry ──────────────────────────────────────────────────────────────────────────────
def stream_web_chat(spec, msgs, last_user, thread_id=None, force_search=False):
    """Run the web-research loop for one chat turn. Yields SSE-shaped event dicts; ends with
    {type:'done'}. If the model errors BEFORE producing any answer text, re-raises so the caller
    can fall back to a plain (non-web) stream — chat never breaks.

    force_search=True when the chat ROUTER routed this turn to the `web` lane — makes the search
    authoritative so a correctly-routed web query can NEVER silently no-op into a stale-memory answer."""
    msgs2 = _augment_system(msgs)
    trace = []
    produced = False
    skip_seen_footer = False     # set when the two-tier path emitted its own closed-set (read-keyed) footer
    sources, seen = [], set()
    try:
        for ev in _run(spec, msgs2, trace, force_search):
            if ev.get("type") == "__no_seen_footer__":          # internal signal — do NOT forward as SSE
                skip_seen_footer = True
                continue
            if ev.get("type") == "step":
                for s in (ev.get("step", {}).get("sources") or []):
                    u = s.get("url")
                    if u and u not in seen:
                        seen.add(u); sources.append(s)
            elif ev.get("type") == "content" and ev.get("delta"):
                produced = True
            yield ev
    except Exception as e:                                       # noqa: BLE001
        if produced:
            # Full exception (may carry internal hostnames / upstream provider error bodies) → server log only;
            # the client gets a generic note so no internal infra detail is streamed back (SOC2 error hygiene).
            print(f"[webtool] web search interrupted: {type(e).__name__}: {e}", flush=True)
            yield {"type": "content", "delta":
                   "\n\n_(Web search was interrupted, please retry. The above reflects what I gathered.)_"}
        else:
            _trace(last_user, spec, trace, err=f"{type(e).__name__}: {e}")
            raise
    # FALLBACK seen-in-search footer — only when the closed-set (read-keyed) footer was NOT emitted
    # (e.g. no page was successfully read, only snippets). Otherwise the read-keyed footer stands.
    # Also gated on ANSWER_SOURCES (default OFF): no in-answer Sources list — the UI widget has them.
    if produced and sources and not skip_seen_footer and config.ANSWER_SOURCES:
        foot = ["\n\n**Sources**"]
        for i, s in enumerate(sources[:8], 1):
            foot.append(f"{i}. [{s.get('title') or s.get('domain') or s['url']}]({s['url']})")
        footer = "\n".join(foot)
        for i in range(0, len(footer), 24):
            yield {"type": "content", "delta": footer[i:i + 24]}
    _trace(last_user, spec, trace)
    yield {"type": "done"}


def _trace(last_user, spec, trace, err=None):
    """One inspectable log line per turn: the deciding signal + every web action taken."""
    hint = route_hint(last_user or "")
    q = (last_user or "").strip().replace("\n", " ")
    if len(q) > 90:
        q = q[:90] + "…"
    acts = "; ".join(f"{a}:{d}" for a, d in trace) or "none"
    suffix = f" ERROR={err}" if err else ""
    print(f"[webtool] model={(spec or {}).get('id', '?')} lean={hint['lean']} "
          f"signal={hint['signal']!r} q={q!r} actions=[{acts}]{suffix}", flush=True)
