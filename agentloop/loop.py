"""The generic multi-step tool-calling agent loop.

This is `webtool/agent.py::_run_single` lifted VERBATIM in structure (the proven, provider-agnostic
ReAct loop with leaked-JSON salvage + a forced-synthesis fallback) with ONE change: the hardcoded
web-only `_exec_tool` if-ladder is replaced by a `registry` lookup. So the model can chain ANY
registered tools (web, KG, investigate, memory, …) in one turn, on the same OSS models.

Entry: `run(spec, msgs, tool_names=None, trace=None)` → a generator of SSE-shaped event dicts
({type:'reasoning'|'content'|'step'|'done'|'error', ...}), identical to what `stream_web_chat` yields
and what the frontend already renders.

Transport (NVIDIA/Mistral OpenAI-compatible + Gemini native) is reused from `webtool.providers`; the
tool schemas + handlers come from `agentloop.registry`. No webtool/server runtime path is modified.
"""
import hashlib
import json
import os
import re
import time

from webtool import providers
from brain import provider as _provider   # the ONE provider registry (stdlib-only)
from . import registry

MAX_TURNS = int(os.environ.get("AGENTLOOP_MAX_TURNS", "14"))     # max tool-call rounds before forced synth
BURST_SLEEP = float(os.environ.get("AGENTLOOP_BURST_SLEEP", "0"))  # gap between back-to-back tool calls
MAX_SEC = float(os.environ.get("AGENTLOOP_MAX_SEC", "300"))      # wall-clock budget for the whole loop
STUCK_LIMIT = int(os.environ.get("AGENTLOOP_STUCK_LIMIT", "3"))  # identical tool-call repeats before a loop-guard
# Compaction threshold — compress OLDER tool results only after we cross this. All 3 chat models are
# 1M-context (DeepSeek V4 Flash / Nemotron 3 Ultra & Super), so ~2.4M chars (≈600K tokens) is a
# healthy operating band that still keeps a big margin under the model cap for the actual reply.
CONTEXT_BUDGET = int(os.environ.get("AGENTLOOP_CONTEXT_CHARS", "2400000"))  # compress old tool results past this
KEEP_RECENT_TOOLS = int(os.environ.get("AGENTLOOP_KEEP_RECENT_TOOLS", "8"))
# LIVE ANSWER STREAMING — emit clean answer prose to the client AS IT ARRIVES instead of holding the whole
# round and flushing at round-end. The round-end flush made every answer land in one burst only after the
# model had finished generating it (measured: first_content == last_content, i.e. a ~5s dead wait on a
# normal question), which is what made the chat feel slow even when the API was fast. Live streaming is
# safe here because each delta is ALREADY leak-vetted above the buf/live split, and because the supported
# models put their planning in the `reasoning` channel — a tool round streams reasoning→tool_calls and
# emits no content at all (verified live: deepseek/nemotron never narrate content then call a tool).
# Set AGENTLOOP_LIVE_CONTENT=0 to restore the buffer-then-flush behaviour.
LIVE_CONTENT = os.environ.get("AGENTLOOP_LIVE_CONTENT", "1") == "1"


def _ctx_chars(messages):
    return sum(len(m.get("content") or "") + len(str(m.get("tool_calls") or "")) for m in messages)


def _compress_tool_results(messages):
    """Phase-F context compression: a long code/data investigation accumulates many big tool results and
    can blow the model's context window. When over budget, replace the CONTENT of the OLDER tool-role
    messages with a short stub (keeping the most recent KEEP_RECENT_TOOLS full + the tool_call_id intact,
    so the assistant/tool pairing the provider requires is never broken). Recent evidence stays verbatim."""
    if _ctx_chars(messages) <= CONTEXT_BUDGET:
        return
    tool_idx = [i for i, m in enumerate(messages) if m.get("role") == "tool"]
    for i in tool_idx[:-KEEP_RECENT_TOOLS] if len(tool_idx) > KEEP_RECENT_TOOLS else []:
        c = messages[i].get("content") or ""
        if len(c) > 200:
            messages[i]["content"] = c[:160].rstrip() + " … [earlier tool result trimmed to fit context]"
        if _ctx_chars(messages) <= CONTEXT_BUDGET:
            break


def _compress_gemini(contents):
    """Gemini-path context compression (the mirror of _compress_tool_results — without it the GEMINI agent
    had ZERO compression and a long investigation could blow its window, breaking model-agnosticism). Trims
    the CONTENT of OLDER functionResponse parts when over budget; keeps the recent KEEP_RECENT_TOOLS full and
    the functionCall/functionResponse structure intact (Gemini requires that pairing)."""
    def _chars():
        return sum(len(str(c)) for c in contents)
    if _chars() <= CONTEXT_BUDGET:
        return
    fr_idx = [i for i, c in enumerate(contents)
              if c.get("role") == "user" and any("functionResponse" in (p or {}) for p in (c.get("parts") or []))]
    for i in fr_idx[:-KEEP_RECENT_TOOLS] if len(fr_idx) > KEEP_RECENT_TOOLS else []:
        for p in contents[i].get("parts") or []:
            fr = p.get("functionResponse")
            if fr and isinstance(fr.get("response"), dict):
                res = fr["response"].get("result")
                if isinstance(res, str) and len(res) > 200:
                    fr["response"]["result"] = res[:160].rstrip() + " … [earlier tool result trimmed to fit context]"
        if _chars() <= CONTEXT_BUDGET:
            break


def _call_sig(name, raw_args):
    """A stable signature for a tool call (name + normalized args) → detect a model looping on it. HASHES the
    full args (was a 240-char slice, which collided two DISTINCT large greps — long `a|b|c…` regexes or bash
    commands share the first 240 chars — into one signature and wrongly loop-guarded a legit audit sweep)."""
    try:
        a = raw_args if isinstance(raw_args, dict) else json.loads(raw_args or "{}")
        payload = json.dumps(a, sort_keys=True, default=str)
    except Exception:                                           # noqa: BLE001
        payload = str(raw_args)
    return name + "|" + hashlib.sha1(payload.encode("utf-8", "ignore")).hexdigest()


def _is_cycling(history, sig, max_len=6, reps=2):
    """ABABAB alternating-cycle detector (Roo Code pattern): would appending `sig` to `history` create a
    repeating cycle of length 2..6 (≥2 reps)? Catches ping-pong loops the identical-repeat (AAA) detector
    misses — e.g. search A → read B → search A → read B. Returns the cycle length (0 = no cycle)."""
    seq = list(history) + [sig]
    n = len(seq)
    for L in range(2, max_len + 1):
        need = L * reps
        if n < need:
            continue
        tail = seq[-need:]
        pattern = tail[:L]
        if all(tail[i] == pattern[i % L] for i in range(need)):
            return L
    return 0


# ── small local helpers (copied from webtool/agent.py so this package is self-contained) ──────
def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except Exception:                                            # noqa: BLE001
        return {}


def _is_jsonish(text):
    """True if `text` is JUST a JSON value (a leaked tool call), not real prose."""
    t = (text or "").strip()
    if not (t.startswith("{") or t.startswith("[")):
        return False
    try:
        json.loads(t)
        return True
    except Exception:                                            # noqa: BLE001
        # Providers sometimes emit several bare function-call objects back-to-back instead of one
        # JSON array. That whole sequence is machinery, never an answer.
        if _json_objects(t) is not None:
            return True
        return bool(re.match(r"^\{.*\}$", t, re.S)) and len(t) < 600


def _json_objects(text):
    """Decode adjacent top-level JSON objects only when they consume the whole string."""
    source = (text or "").strip()
    if not source:
        return None
    dec, pos, objects = json.JSONDecoder(), 0, []
    while pos < len(source):
        while pos < len(source) and source[pos].isspace():
            pos += 1
        if pos >= len(source):
            break
        if source[pos] != "{":
            return None
        try:
            obj, end = dec.raw_decode(source, pos)
        except Exception:
            return None
        if not isinstance(obj, dict):
            return None
        objects.append(obj)
        pos = end
    return objects or None


def _canonical_tool_name(name):
    """Resolve a provider-mangled name only if it maps to an actually registered tool."""
    raw = str(name or "").strip()
    candidates = [raw]
    if "*" in raw:
        # Some model providers serialise underscore-separated function names as `kg*count`.
        candidates.append(raw.replace("*", "_"))
    for candidate in candidates:
        if registry.has(candidate):
            return candidate
    return ""


def _salvage_leaked(text):
    """A model sometimes prints a tool call as content. Turn that bare JSON back into a real tool call
    so we execute it instead of showing it. Registry-aware (any registered tool name). Returns [call]
    or None."""
    t = (text or "").strip()
    objects = _json_objects(t)
    if objects is None:
        return _parse_xml_calls(t)               # not JSON → try XML/<function=> tool-call formats
    calls = []
    for n, obj in enumerate(objects):
        name = _canonical_tool_name(obj.get("name") or obj.get("tool") or obj.get("function"))
        if not name:
            continue
        a = obj.get("arguments") or obj.get("args") or obj.get("input") or obj.get("parameters") or {}
        if isinstance(a, str):
            try:
                a = json.loads(a)
            except Exception:                                    # noqa: BLE001
                a = {}
        calls.append({"id": f"salv_{n}", "name": name,
                      "arguments": json.dumps(a if isinstance(a, dict) else {})})
    if calls:
        return calls
    # SECURITY (egress-sink hardening): the bare {"url": …} / {"query": …} shorthand salvage is REMOVED.
    # It promoted any stray JSON object with a `url`/`query` key that the model echoed into its content
    # channel into a real read_page/web_search egress — with NO explicit, schema-validated tool call. That
    # is an SSRF/exfiltration sink: attacker-controlled tool output (a scraped/fetched page, a KG record)
    # echoed as {"url":"http://internal/…"} would trigger an unauthenticated outbound fetch. Egress may now
    # fire ONLY from a structured tool_calls field or an EXPLICITLY-NAMED leaked call (the `name` branch
    # above, e.g. {"name":"read_page","arguments":{…}}) — never from bare free-text shorthand.
    return None


# ── model-agnostic leaked-tool-call handling (some models emit a tool call as TEXT, not the structured
#   `tool_calls` field — MiniMax M3 intermittently prints `<invoke name="read_file"><path>…</path></invoke>`
#   with `]<]minimax[>[` separator artifacts; others use `<function=name>{json}</function>`). We PARSE these
#   so the tool still executes, and STRIP any residual markup so it NEVER pollutes the answer. ──────────────
# `functions.<name>:<n> {json}` is how Kimi K2.6 (NVIDIA) intermittently LEAKS a tool call as text instead of
# the structured tool_calls field — the `:<digit> {` makes it unambiguous (never appears in real prose).
_LEAK_HEAD_RX = re.compile(r"<\s*tool_call|<\s*invoke\b|<\s*function\s*=|\]<\]\w+\[>\[|<\|tool|functions\.[\w.\-]+:\d+\s*\{", re.I)
# MID-STREAM (after prose) uses ONLY the unambiguous leak markers — a bare `<invoke>` mid-text can be a
# code answer EXPLAINING tool syntax, but the `]<]minimax[>[` separator / `<tool_call>` wrapper / `<|tool`
# never appear in real prose. Keeps the post-prose detector from eating a legitimate explanation.
_LEAK_MID_RX = re.compile(r"\]<\]\w+\[>\[|<\s*tool_call|<\s*function\s*=|<\|tool|functions\.[\w.\-]+:\d+\s*\{", re.I)
_XML_INVOKE_RX = re.compile(r'<invoke\s+name=["\']?([\w.\-]+)["\']?\s*>(.*?)</invoke>', re.I | re.S)
_XML_PARAM_RX = re.compile(r'<([\w.\-]+)\s*>(.*?)</\1>', re.S)
_FUNC_RX = re.compile(r'<function\s*=\s*["\']?([\w.\-]+)["\']?\s*>(.*?)</function>', re.I | re.S)
_FUNC_DOT_RX = re.compile(r'functions\.([\w.\-]+):\d+\s*(\{[\s\S]*?\})')   # Kimi leak: functions.tool:0 {json}


# Model tokenizers emit UNICODE LOOKALIKES of the ASCII tool-call syntax. DeepSeek — the DEFAULT chat model
# and head of CHAT_FALLBACK_CHAIN — writes its calls as:
#     <｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>kg_count
# using FULLWIDTH VERTICAL LINE (U+FF5C '｜'), not ASCII '|'. Every leak pattern below is ASCII (`<\|tool`,
# `<\|[^|>]{0,40}\|>`), so NONE of them matched and DeepSeek's own tool syntax reached the user verbatim
# mid-answer (the head-of-content case is caught by _LeakGuard's '{'/'<' latch; PROSE-then-call was not).
# The sentencepiece '▁' half was already handled below — only the pipe half was missed.
# Normalizing is index-SAFE: both mappings are single-char → single-char, so a match offset on the
# normalized string is valid on the original. We therefore MATCH on the normalized text and still EMIT
# the original bytes untouched.
def _norm_special(s):
    """Fold model-specific unicode lookalikes to ASCII so the leak patterns match. Length-preserving."""
    return (s or "").replace("｜", "|").replace("▁", "_")


def _strip_special(text):
    """Remove leaked special-token / separator artifacts some models emit between tags."""
    if not text:
        return text or ""
    text = _norm_special(text)                             # ｜→| and ▁→_ so the patterns below can match
    text = re.sub(r"\]<\]\w+\[>\[", "", text)              # ]<]minimax[>[  (MiniMax separator)
    text = re.sub(r"<\|[^|>]{0,40}\|>", "", text)          # <|...|>  special tokens (incl. DeepSeek's <｜…｜>)
    return text


def _coerce_val(v):
    s = (v or "").strip()
    if re.fullmatch(r"-?\d+", s):
        return int(s)
    if re.fullmatch(r"-?\d*\.\d+", s):
        return float(s)
    if s.lower() in ("true", "false"):
        return s.lower() == "true"
    return s


def _parse_xml_calls(text):
    """Parse leaked NON-JSON tool calls emitted as TEXT. Returns [call,...] (only KNOWN tools) or None."""
    t = _strip_special(text or "")
    calls = []
    for m in _XML_INVOKE_RX.finditer(t):                   # <invoke name="tool"><p>v</p>…</invoke>
        name = m.group(1)
        if not registry.has(name):
            continue
        body = (m.group(2) or "").strip()
        args = None
        if body.startswith("{"):                            # some emit a JSON body inside <invoke>
            try:
                args = json.loads(body)
            except Exception:                              # noqa: BLE001
                args = None
        if args is None:
            args = {pm.group(1): _coerce_val(pm.group(2)) for pm in _XML_PARAM_RX.finditer(body)}
        calls.append({"id": f"xml_{len(calls)}", "name": name, "arguments": json.dumps(args)})
    if not calls:
        for m in _FUNC_RX.finditer(t):                      # <function=name>{json}</function>
            name = m.group(1)
            if not registry.has(name):
                continue
            jb = (m.group(2) or "").strip()
            try:
                args = json.loads(jb) if jb.startswith("{") else {}
            except Exception:                              # noqa: BLE001
                args = {}
            calls.append({"id": f"fn_{len(calls)}", "name": name, "arguments": json.dumps(args)})
    if not calls:
        for m in _FUNC_DOT_RX.finditer(t):                  # functions.name:0 {json}  (Kimi K2.6 NVIDIA leak)
            name = m.group(1)
            if not registry.has(name):
                continue
            try:
                args = json.loads(m.group(2))
            except Exception:                              # noqa: BLE001
                args = {}
            calls.append({"id": f"fd_{len(calls)}", "name": name, "arguments": json.dumps(args)})
    return calls or None


def _strip_tool_markup(text):
    """Final safety net: remove any leaked tool-call markup from a displayed answer so no model's tool-call
    syntax ever reaches the user. Only touches genuine tool-call blocks/tags + the separator artifacts."""
    t = _strip_special(text or "")
    t = re.sub(r"<tool_call>.*?</tool_call>", "", t, flags=re.S | re.I)
    t = re.sub(r"<invoke\s+name=.*?</invoke>", "", t, flags=re.S | re.I)
    t = re.sub(r"<function\s*=.*?</function>", "", t, flags=re.S | re.I)
    t = re.sub(r"functions\.[\w.\-]+:\d+\s*\{[\s\S]*?\}", "", t)  # Kimi functions.tool:0 {json} leak
    t = re.sub(r"</?tool_call>|</?invoke>", "", t, flags=re.I)   # stray unmatched wrappers
    return t.strip()


def _emit_answer(text):
    """Stream a buffered answer out in small chunks so the frontend still types it out. Strips any leaked
    tool-call markup as a final net (no model's tool syntax ever reaches the user, on ANY emit path)."""
    text = _strip_tool_markup(text or "") if (text and _LEAK_HEAD_RX.search(text)) else (text or "")
    for i in range(0, len(text), 24):
        yield {"type": "content", "delta": text[i:i + 24]}


class _LeakGuard:
    """Per-turn content guard for leaked TEXT tool calls (any model's format: MiniMax `]<]minimax[>[<invoke…`,
    `<tool_call>`, `<function=…>`). Feed each streamed content delta → returns the prefix that is SAFE to show
    live NOW; once a leak marker appears it LATCHES and captures everything after it into `.buf` instead of
    streaming. Used on EVERY content-emit path so no model can leak markup to the user.

    BARE-JSON LEAK (the hole that let `{"tool": "kg_search_records", "args": {…}}` reach a user): a leaked call
    written as plain JSON carries NONE of the marker syntax the regexes above look for, so `feed()` happily
    streamed it out — and in the synthesis round that made the JSON itself the "answer" (`if streamed: answered`).
    The main round never had this bug: it classifies on the FIRST content char (`first in "{<"`). So the guard now
    applies that SAME rule — if the content STARTS with '{' (bare-JSON call) or '<' (leaked tool XML / dashboard
    HTML), latch immediately and stream nothing. `_salvage_leaked` then turns it into a REAL tool call and the
    round composes a proper answer; `_looks_like_html` renders a leaked dashboard as a widget. Only the opening
    char is judged — prose that merely CONTAINS JSON/`<` later is untouched (a mid-text `<invoke>` can legitimately
    be a code answer explaining tool syntax, which is why _LEAK_MID_RX stays narrow). '[' is deliberately NOT a
    trigger: a real answer can open with a citation marker like "[1] …"."""
    __slots__ = ("tail", "leaked", "buf", "started")

    def __init__(self):
        self.tail, self.leaked, self.buf, self.started = "", False, [], False

    def feed(self, data):
        if self.leaked:
            self.buf.append(data)
            return ""
        if not self.started and (data or "").strip():
            self.started = True
            if data.lstrip()[0] in "{<":        # bare-JSON tool call / leaked markup → never show it
                self.leaked = True
                self.buf.append(data)
                return ""
        # Match on the NORMALIZED text (｜→|, ▁→_) so a model's unicode tool syntax — DeepSeek's
        # `<｜tool▁calls▁begin｜>` — is caught by the same ASCII patterns. _norm_special is
        # length-preserving, so `mm.start()` indexes the ORIGINAL correctly and we emit raw bytes.
        nd = _norm_special(data)
        if not (_LEAK_MID_RX.search(nd) or _LEAK_HEAD_RX.search(_norm_special(self.tail[-16:]) + nd)):
            self.tail = (self.tail + data)[-32:]
            return data
        self.leaked = True
        mm = _LEAK_MID_RX.search(nd) or _LEAK_HEAD_RX.search(nd)
        cut = mm.start() if mm else 0
        self.buf.append(data[cut:])
        return data[:cut]

    def buffered(self):
        return "".join(self.buf)


def _looks_like_html(text):
    """A leaked DASHBOARD: the model wrote HTML into its answer instead of calling show_widget."""
    t = (text or "").lstrip()
    if not t.startswith("<"):
        return False
    return bool(re.search(r"<(div|table|svg|section|ul|ol)\b", t, re.I)) and "</" in t


def _html_widget_event(text):
    """Render a leaked HTML block as a widget (what the model meant to do via show_widget)."""
    html = (text or "").strip()
    kind = "svg" if html.lower().startswith("<svg") else "html"
    m = re.search(r'dash-title[^>]*>([^<]{1,80})', html) or re.search(r"<h[1-3][^>]*>([^<]{1,80})", html, re.I)
    title = (m.group(1).strip() if m else "Dashboard")
    wid = "w" + hashlib.sha1(html.encode("utf-8", "ignore")).hexdigest()[:10]
    return {"type": "widget", "widget": {"id": wid, "title": title, "kind": kind, "code": html}}


_SYNTH_NUDGE = (
    "Now write the FINAL answer for me: clear, comprehensive prose that DIRECTLY answers my question "
    "using ONLY what the tools returned. Cite the specific numbers/sources the tools gave back; if the "
    "evidence was thin or conflicting, say so and state your confidence. If a tool returned a "
    "'[TOOL ERROR]' or no data, treat it as a FAILURE — say the lookup failed and do NOT invent a "
    "number, a source, or a chart to fill the gap (never show a dashboard built on missing data). Do "
    "NOT output JSON and do NOT describe tool calls — just the answer.")

# CODE SELF-VERIFICATION (Reflexion / SWE-agent pattern): before a CODE answer is committed, force the
# model to critically review it — did it confirm THE thing (traced from the entry point), or stop at the
# first plausible hit? This is the single biggest lever to close the gap to a top-tier model: it triggers
# the "wait, did I actually confirm this?" check that strong models do natively and weak ones skip. The
# model then EITHER keeps investigating with the tools (loops deeper) OR re-states a verified answer.
CODE_SELFCHECK = os.environ.get("CODE_SELFCHECK", "1") == "1"
CODE_SELFCHECK_MAX = int(os.environ.get("CODE_SELFCHECK_MAX", "1"))   # verification rounds per code turn
# The draft that SEEDS the self-check round must be visible to the model IN FULL — a fixed 2000-char cap
# silently dropped findings 4-15 of a ranked security audit (the review round then re-composed from a
# truncated memory of its own draft). Generous cap; the nudge tells the model to write a CORRECTED answer,
# not echo the draft, so a full draft here is safe.
CODE_SELFCHECK_DRAFT_CHARS = int(os.environ.get("CODE_SELFCHECK_DRAFT_CHARS", "16000"))
# Forced-synthesis nudge for a CODE turn that hit the turn/time CAP mid-sweep (so it never skips the review
# + completeness the natural-finish path runs): compose a COMPLETE, ranked answer and be honest about scope.
_CODE_SYNTH_NUDGE = (
    "Now write your FINAL answer from what the tools returned. If this was a broad review/audit, do a quick "
    "COMPLETENESS check first — which classes/areas + which files did you actually inspect, and which did "
    "you NOT reach — then present ALL your findings RANKED BY SEVERITY (critical→low), each with the exact "
    "`path:line`, the concrete risk, and a specific fix. Do not silently drop findings. Cite ONLY code you "
    "actually read; if a `path:line` isn't from a tool result this turn, leave it out. Be honest about any "
    "area you ran out of budget to cover. No JSON, no tool-call descriptions — just the answer.")


def _has_code(trace):
    return any(isinstance(t, (tuple, list)) and t and isinstance(t[0], str) and t[0].startswith("code_")
               for t in (trace or []))


# idempotent read-only tools: a re-run is wasteful but sometimes LEGITIMATE (e.g. re-read a file whose
# result was trimmed by context compaction), so they get a HIGHER identical-repeat threshold than the hard
# STUCK_LIMIT — the ABABAB cycle guard still catches a genuine ping-pong loop on them.
_READONLY_TOOLS = frozenset({
    "read_file", "code_search", "codebase_search", "find_files", "list_dir", "code_outline", "repo_map",
    "trace_calls", "find_definition", "find_references"})


# KG DATA-LOOKUP tools. A model can fire MANY of these with DIFFERENT args (distinct signatures) and so
# evade both the identical-repeat and the ABABAB cycle guards — flailing without ever answering. This is
# the classic failure on an OPEN DIAGNOSTIC question ('is there an issue with DTF printing and the
# warehouse') that a pile of counts cannot settle: the model should have called deep_investigate, not
# looped on kg_count/kg_sample. The churn guard below counts DISTINCT data lookups and, once it crosses
# the limit with no answer, nudges the model ONCE to converge-or-escalate.
_DATA_LOOKUP_TOOLS = frozenset({
    "kg_count", "kg_breakdown", "kg_classify", "kg_sample", "kg_search_records", "kg_multi_search",
    "data_lookup", "field_index", "distinct_field_values"})
# distinct data lookups in ONE turn before the convergence nudge fires (a normal data question is 1-4
# calls: sample → count, or a couple of breakdowns; 6+ distinct lookups with no answer = flailing).
DATA_CHURN_LIMIT = int(os.environ.get("AGENTLOOP_DATA_CHURN_LIMIT", "6"))


# IMPORTANT: this is an INSTRUCTION, never a query. It must NOT contain a quotable noun-phrase a literal
# tool-using model would copy verbatim into a search (the old "find where it's actually invoked" made Kimi
# grep that exact sentence, repeat it, and trip the loop guard). Phrase every step as an ACTION on
# CODEBASE tokens, and tell the model explicitly not to search this text.
_SELFCHECK_NUDGE = (
    "--- REVIEW INSTRUCTIONS (follow these; do NOT pass any of this text as a tool argument) ---\n"
    "Before your draft is shown, verify it like a senior engineer. Search only for CONCRETE code tokens "
    "(symbol names, file paths, identifiers) that appear in THIS codebase — NEVER for a sentence from these "
    "instructions, and do NOT repeat a search that already returned the same result:\n"
    "1. THE RIGHT ONE: is the file/symbol you landed on the one actually CONNECTED to what was asked, or just "
    "the first name match? Codebases have several similarly-named things (e.g. several router files, many "
    "route/handle functions). Confirm by searching for that symbol's own call sites and imports.\n"
    "2. CONFIRMED vs ASSUMED: for each key claim, did a tool result actually show it? Re-check the unconfirmed "
    "ones with code_search (grep) / find_files (glob) / read_file (search for the symbol's definition + call "
    "sites with grep).\n"
    "3. CHASE WHAT YOU SKIPPED: a search that returned 0, or a file/symbol you named but never opened — open "
    "it now.\n"
    "4. NEGATIVE CLAIMS — the biggest hallucination risk: does your draft state anything is MISSING, absent, "
    "not present, not implemented, removed, or 'not in the repo'? If so, do NOT ship that from a single "
    "failed lookup. Re-verify with 2+ DISTINCT searches first — find_files the bare name, code_search a "
    "symbol it would contain, list_dir the parent directory — because a file named for what you sought often "
    "EXISTS at a different path. If it turns up, fix the claim. If it genuinely stays empty, keep the claim "
    "but SCOPE it to the snapshot ('not present in <repo>@<commit>; may exist in newer/local changes') — "
    "never a bare 'X is missing from the repo'.\n"
    "5. CLAIMS & SEVERITY — for EVERY bug/vulnerability/defect in your draft, cut the ones that don't "
    "survive: (a) REACHABLE? Can you point at the REAL path from user/attacker-controlled input to the sink? "
    "If the value reaching it is a hardcoded constant, an internal enum, or operator-only config, it is NOT "
    "exploitable — drop it or demote it to a note (never write the disqualifier 'these are constants, not "
    "user input' and still rate it HIGH). (b) IS IT ACTUALLY A CONTROL? A fail-closed guard, an allowlist, a "
    "dev-only fallback gated on an env/loopback check, a token a worker REQUIRES to authenticate — that is a "
    "DEFENSE, not a defect: remove it from the findings. (c) SEVERITY EARNED? CRITICAL/HIGH requires a "
    "demonstrated reachable exploit; if it needs 'assume prior RCE / already admin', it is LOW hardening — "
    "downgrade it. (d) FIX VALID? Would your fix actually work WITHOUT breaking what the code needs (read "
    "it), and can the platform even express it? Correct it if not.\n"
    "If everything checks out, write your final corrected answer. If not, investigate further first, then "
    "answer. Keep it to a few targeted checks — don't loop.")


def _exec(name, args, trace):
    """Execute one registered tool call, yielding its timeline step(s); the FINAL yield is
    ('__result__', result_string). Mirrors webtool/agent.py::_exec_tool but registry-driven."""
    h = registry.handler(name)
    if h is None:
        # Don't expose the full internal tool inventory back into model/user context (F111).
        yield ("__result__", f"Unknown or unavailable tool {name!r}.")
        return
    try:
        yield from h(args, trace)
    except Exception as e:                                       # noqa: BLE001 — a tool error must not crash the loop
        # Log the full exception SERVER-SIDE only; return a generic message so raw exception text
        # (internal paths, DB/SQL fragments, connection details) never leaks into model/user context (F111).
        print(f"[agentloop] tool {name!r} failed: {type(e).__name__}: {e}", flush=True)
        yield ("__result__", f"{name} failed — the tool could not complete.")


# ── the loop (structure lifted from webtool/agent.py::_run_single) ─────────────────────────────
def run(spec, msgs, tool_names=None, trace=None, cancel_fn=None, max_turns=None, max_sec=None):
    """Generic agent loop. `spec` = a model spec ({provider,id,max_tokens,extra}); `msgs` = the
    OpenAI-style message list (system + conversation); `tool_names` = which registered tools to expose
    (None = all); `cancel_fn` = optional callable → True to stop (a STOP button); `max_turns`/`max_sec` =
    optional per-call overrides of MAX_TURNS/MAX_SEC — a DYNAMIC, deeper budget for a broad task (a security
    audit, 'check every file') vs a lean one for a narrow lookup. Yields SSE event dicts."""
    if trace is None:
        trace = []
    _max_turns = int(max_turns) if max_turns else MAX_TURNS
    _max_sec = float(max_sec) if max_sec else MAX_SEC
    # Tool schemas are an authorization boundary, not just model UX.  A provider/model can emit an arbitrary
    # structured or leaked function name; never let a name registered elsewhere in-process become executable
    # merely because it exists in ``registry``.  This is especially important for the tenant-scoped code tools.
    allowed_names = set(tool_names) if tool_names is not None else set(registry.names())

    def _stop():
        try:
            return bool(cancel_fn and cancel_fn())
        except Exception:                                       # noqa: BLE001
            return False

    provider = (spec or {}).get("provider", "nvidia")

    if provider == "gemini":
        contents, system = providers.to_gemini(msgs)
        st = {"contents": contents, "system": system}
        gtools = registry.gemini_tools(tool_names)

        def stream(tc, light=False):
            return providers.stream_turn_gemini(spec, st["contents"], st["system"], tools=gtools,
                                                mode=("NONE" if tc == "none" else "AUTO"), light=light)

        def record(calls, results):
            _parts = []
            for c in calls:
                _p = {"functionCall": {"name": c["name"], "args": _parse_args(c["arguments"])}}
                _sig = c.get("thought_signature")    # Gemini 3.x REQUIRES the thoughtSignature echoed back
                if _sig:
                    _p["thoughtSignature"] = _sig
                _parts.append(_p)
            st["contents"].append({"role": "model", "parts": _parts})
            st["contents"].append({"role": "user", "parts": [
                {"functionResponse": {"name": c["name"], "response": {"result": r}}}
                for c, r in zip(calls, results)]})
            _compress_gemini(st["contents"])       # Phase-F: keep gemini in budget too (model-agnostic)

        def nudge(text):
            st["contents"].append({"role": "user", "parts": [{"text": text}]})

        def draft_turn(text):                          # record the buffered draft as a MODEL turn (so the
            st["contents"].append({"role": "model", "parts": [{"text": text}]})  # next user-nudge alternates
    else:
        messages = list(msgs)
        ntools = registry.nvidia_tools(tool_names)        # OpenAI tool schema (NVIDIA/Mistral/OpenRouter share it)
        # Route by provider. OpenRouter (nemotron/gemma/laguna) is OpenAI-compatible → its own streamer; without
        # this an openrouter spec hit stream_turn_nvidia → 404 → "the tools hit an error" (nemotron code-tool bug).
        if provider == "mistral":
            _turn_fn = providers.stream_turn_mistral
        elif provider == "openrouter":
            _turn_fn = providers.stream_turn_openrouter
        elif _provider.is_primary(provider):
            _turn_fn = providers.stream_turn_primary
        else:
            _turn_fn = providers.stream_turn_nvidia

        def stream(tc, light=False):
            return _turn_fn(spec, messages, tools=ntools, tool_choice=tc, light=light)

        def record(calls, results):
            messages.append({"role": "assistant", "content": "", "tool_calls": [
                {"id": c["id"], "type": "function",
                 # RE-SERIALIZE the args before relaying: a malformed/truncated `arguments` (a leaked or
                 # cut-off tool call) would otherwise make the provider 400 on the next turn with
                 # "Expecting ':' delimiter". _parse_args returns {} on bad JSON, so we always send valid JSON;
                 # for already-valid args this is a semantic no-op (same parsed object).
                 "function": {"name": c["name"], "arguments": json.dumps(_parse_args(c["arguments"]))}} for c in calls]})
            for c, r in zip(calls, results):
                messages.append({"role": "tool", "tool_call_id": c["id"], "content": r})
            _compress_tool_results(messages)        # Phase-F: trim older results if over the context budget

        def nudge(text):
            messages.append({"role": "user", "content": text})

        def draft_turn(text):                          # record the buffered draft as an ASSISTANT turn
            messages.append({"role": "assistant", "content": text})

    t_start = time.time()
    seen_calls = {}                                            # call signature -> times executed (stuck-detector)
    call_history = []                                         # recent call sigs (rolling) for ABABAB cycle detect
    _selfchecks = 0                                            # CODE self-verification rounds done this turn
    _data_lookup_sigs = set()                                 # DISTINCT data-lookup sigs (churn/convergence guard)
    _churn_nudged = False                                     # convergence nudge fired at most once per turn
    _can_investigate = "deep_investigate" in allowed_names    # is escalation actually available this turn?
    for _turn in range(_max_turns):
        if _stop():
            return
        # WALL-CLOCK GUARD (reliability): a runaway/slow loop can't spin forever — once over budget, stop
        # taking tool calls and go straight to the synthesis nudge below with what we already have.
        if time.time() - t_start > _max_sec:
            break
        # CODE-turn self-verification: when code tools were used and we still have a verification round
        # left, BUFFER the draft answer (don't stream it) so we can force a critical review first. Scoped
        # to code turns (trace has code_*) → web/lookup/investigation/scrape/chat are byte-identical.
        code_mode = CODE_SELFCHECK and _has_code(trace) and _selfchecks < CODE_SELFCHECK_MAX
        calls, live, buf, first, suspect = None, [], [], None, False
        live_emitted = False           # True once clean prose has been streamed to the client THIS round
        # ── TELL THE USER THE MODEL IS THINKING, BEFORE IT PRODUCES ANYTHING ──────────────────
        # MEASURED on a live web turn: after the last tool step, 55 SECONDS passed with NO event of
        # any kind before the first `reasoning` delta arrived. Nothing was wrong — the model was
        # prefilling a large evidence prompt — but the client has no way to distinguish that from a
        # hung turn, and the user reported it as exactly that ("it looks like the final synthesizing
        # is freeze"). `stream()` blocks until the provider's first chunk, so the ONLY place this can
        # be announced is here, before the call. Emitted only on a round that FOLLOWS tool use: a
        # plain chat turn has no gap to explain and should not grow a spurious step.
        if _turn > 0 and trace:
            _n_read = sum(1 for t in trace if isinstance(t, (list, tuple)) and t and t[0] == "read")
            yield {"type": "step", "step": {
                "kind": "synthesis", "sid": f"synth_{_turn}",
                "title": "Analyzing the sources and writing the answer",
                "detail": (f"reasoning over {_n_read} page{'s' if _n_read != 1 else ''} read so far"
                           if _n_read else "reasoning over the results gathered so far")}}
        for kind, data in stream("auto"):
            if _stop():
                return
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                # STREAMING-ORDER: a model that narrates prose THEN calls a tool would stream that narration
                # as the ANSWER before its tool steps appear (the "answer text shows before the reasoning/
                # steps finish" glitch). The original fix was to buffer ALL content and classify at round-end
                # — correct, but it also meant the ANSWER of a plain turn was withheld until generation had
                # fully finished, which is the single biggest source of perceived chat latency.
                # Now (LIVE_CONTENT, default on): clean prose streams LIVE as it arrives, and the round-end
                # classification below simply does not re-emit what already went out. The order glitch does
                # not occur on the supported models — they emit reasoning→tool_calls with NO content on a
                # tool round (verified live) — and if one ever did, the narration merely reads as answer text
                # ahead of its steps rather than being lost. code_mode + suspect content still buffer.
                if first is None and data.strip():
                    head = data.lstrip()
                    first = head[0]
                    # leaked tool call '{', leaked dashboard HTML '<', OR a leaked TEXT tool call
                    suspect = (first in "{<") or bool(_LEAK_HEAD_RX.search(_norm_special(head[:48])))
                # MID-STREAM leak salvage (unchanged intent): split clean prose from a leaked tool call so the
                # leak goes to `buf` (salvaged into a real call below) and the clean prose to `live`.
                # Matched on the NORMALIZED delta (｜→|, ▁→_) so DeepSeek's `<｜tool▁calls▁begin｜>` — which is
                # the DEFAULT model's own syntax and matched no ASCII pattern — is caught here instead of being
                # streamed at the user. _norm_special is length-preserving → `_mm.start()` indexes `data`.
                if not suspect and not code_mode:
                    _nd = _norm_special(data)
                    _mm = _LEAK_MID_RX.search(_nd)
                    if _mm:                                  # leak starts inside THIS delta
                        if _mm.start() > 0:
                            live.append(data[:_mm.start()])
                            if LIVE_CONTENT:                 # the clean prefix is real answer text → show it
                                live_emitted = True
                                yield {"type": "content", "delta": data[:_mm.start()]}
                        buf.append(data[_mm.start():])
                        suspect = True
                        continue
                    if _LEAK_MID_RX.search(_norm_special(("".join(live))[-16:]) + _nd):   # split across boundary
                        buf.append(data)
                        suspect = True
                        continue
                if suspect or code_mode:
                    buf.append(data)             # BUFFER — suspect JSON/HTML, OR a code DRAFT pending self-check
                else:
                    live.append(data)
                    if LIVE_CONTENT:             # leak-vetted clean prose → straight to the client
                        live_emitted = True
                        yield {"type": "content", "delta": data}
            elif kind == "tool_calls":
                calls = data
        buffered, streamed = "".join(buf).strip(), "".join(live).strip()
        # salvage a leaked TEXT tool call into a real one when the buffer is suspect OR plainly contains
        # leak markup (the latter also covers a code-mode draft that leaked a tool call mid-text)
        if not calls and buffered and (suspect or _LEAK_HEAD_RX.search(buffered)):
            calls = _salvage_leaked(buffered)
        if calls:
            # Any CLEAN prose the model emitted BEFORE deciding to call tools is pre-tool narration/thinking
            # — surface it as REASONING (it lands in the timeline BEFORE the tool steps), NEVER as answer
            # content. Skipped when it already went out live: it cannot be un-sent, and re-emitting it as
            # reasoning would duplicate it on screen.
            if streamed and not live_emitted:
                yield {"type": "reasoning", "delta": streamed}
            elif streamed:
                print("[agentloop] note: model narrated content then called a tool "
                      f"({len(streamed)} chars already streamed live)", flush=True)
            results = []
            for _ci, c in enumerate(calls):
                # STOP between tool executions (F110): a cancel must halt the in-flight batch BEFORE the
                # next (possibly side-effecting) tool runs — otherwise queued calls still fire post-STOP.
                if _stop():
                    return
                # WALL-CLOCK inside the batch too (not only at turn-top): a slow tool batch on a broad turn
                # would otherwise overshoot the budget by a whole batch. Stop taking NEW tools; the results
                # gathered so far are recorded below and the loop proceeds to synthesis.
                if time.time() - t_start > _max_sec:
                    break
                _sid = f"{_turn}_{_ci}"                 # stable per-CALL id → its start+complete steps pair,
                #                                          and DISTINCT calls never collapse onto one timeline row
                _args = _parse_args(c["arguments"])
                if c.get("name") not in allowed_names:
                    yield {"type": "step", "step": {"kind": "tool", "title": "Blocked unavailable tool",
                                                        "detail": "not authorized for this turn", "sid": _sid}}
                    results.append("This tool is not available for this turn. Use only the tools you were given.")
                    continue
                # STUCK-DETECTOR (reliability): if the model has already made this EXACT call STUCK_LIMIT
                # times, don't run it again (the result won't change). But ALWAYS emit a visible step so the
                # attempt isn't INVISIBLE in the UI (the old silent `continue` is why later repeated searches
                # 'vanished' from the timeline).
                sig = _call_sig(c["name"], c["arguments"])
                seen_calls[sig] = seen_calls.get(sig, 0) + 1
                if c["name"] in _DATA_LOOKUP_TOOLS:            # track DISTINCT data lookups for the churn guard
                    _data_lookup_sigs.add(sig)
                # ABABAB alternating-cycle guard (reliability): catches ping-pong loops the identical-repeat
                # detector misses — search A → read B → search A → read B. Detect a repeating cycle of length
                # 2..6 (≥2 reps) over the rolling call history; block it with a visible step + a [LOOP GUARD]
                # result so the model breaks the pattern (same surface as the identical-repeat guard below).
                _cyc = _is_cycling(call_history, sig)
                call_history.append(sig)
                if len(call_history) > 24:
                    call_history = call_history[-24:]
                _repeat_limit = (STUCK_LIMIT + 3) if c["name"] in _READONLY_TOOLS else STUCK_LIMIT
                if seen_calls[sig] > _repeat_limit or _cyc:
                    yield {"type": "step", "step": {
                        "kind": c["name"] if str(c["name"]).startswith("code_") else "tool",
                        "title": f"Skipped repeat · {c['name']}",
                        "detail": ("alternating-cycle loop guard" if _cyc else "same call already run — loop guard"),
                        "query": str(_args.get("query") or _args.get("pattern") or "")[:60],
                        "guarded": True, "sid": _sid}}
                    results.append(f"[LOOP GUARD] You are repeating a pattern of tool calls "
                                   f"({'alternating A↔B cycle' if _cyc else 'same call several times'}) — "
                                   "the results will not change. Do NOT repeat it. Use what the earlier "
                                   "results gave you, try a DIFFERENT tool or query, or write your final "
                                   "answer now.")
                    continue
                res = ""
                for ev in _exec(c["name"], _args, trace):
                    if isinstance(ev, tuple) and ev[0] == "__result__":
                        res = ev[1]
                    else:
                        if isinstance(ev, dict) and ev.get("type") == "step" and isinstance(ev.get("step"), dict):
                            ev["step"].setdefault("sid", _sid)   # tag the step with its call id
                        yield ev
                results.append(res)
                if BURST_SLEEP:
                    time.sleep(BURST_SLEEP)
            record(calls, results)
            # CONVERGENCE / DATA-CHURN GUARD (reliability): the model fired many DISTINCT data lookups
            # (each a unique signature, so the repeat/cycle guards never triggered) but hasn't answered.
            # This is the open-diagnostic failure — 'is there an issue with X' can't be settled by a pile
            # of counts, and the model will keep flailing to MAX_TURNS. Nudge ONCE: converge on an answer,
            # or escalate to deep_investigate if this is a root-cause/health question (when available).
            if not _churn_nudged and len(_data_lookup_sigs) >= DATA_CHURN_LIMIT:
                _churn_nudged = True
                _esc = (" If the question is really asking whether something is WRONG / broken / risky / "
                        "healthy — a diagnosis, not a number — a stack of counts will NOT settle it: call "
                        "deep_investigate ONCE instead and weave in its cited answer.") if _can_investigate else ""
                nudge("[CONVERGE] You have now run " + str(len(_data_lookup_sigs)) + " different data "
                      "lookups without giving an answer. STOP gathering. Write your best grounded answer "
                      "NOW from what these tools already returned — state plainly what you found and what "
                      "the data does or does not show." + _esc)
            continue
        final = streamed or buffered
        if final and not _is_jsonish(final):
            # CODE SELF-VERIFICATION: before committing a code answer, force ONE critical review round.
            # The model then either keeps investigating (loops deeper) or re-states a verified answer.
            # The draft was buffered (never shown), so the user only ever sees the verified final answer.
            if code_mode:
                _selfchecks += 1
                # Record the draft as the model's OWN turn (so the conversation alternates model→user for
                # the nudge — REQUIRED by Gemini, which rejects two consecutive user turns) then add the
                # short review instruction. Capped so a giant draft can't be echoed back as prose.
                draft_turn(final[:CODE_SELFCHECK_DRAFT_CHARS])   # FULL draft (a 2000-cap dropped audit findings 4-15)
                nudge(_SELFCHECK_NUDGE)
                seen_calls.clear()                     # don't pre-poison the verification pass's re-searches
                continue
            if suspect:                          # buffered content was never streamed → emit now
                if live_emitted:
                    # A leak latched PART-WAY through the round: the clean prose before it already streamed
                    # live, and the only thing still held back is the leaked tool markup — which must never
                    # reach the user. So there is nothing left to emit (re-emitting `final` here would
                    # duplicate the prose the client already rendered).
                    return
                if _looks_like_html(final):      # the model wrote a dashboard as text → render it
                    yield _html_widget_event(final)
                    yield from _emit_answer("Here's the dashboard above — built from the data I pulled.")
                    return
                # strip any leaked tool-call markup (MiniMax XML etc.); if NOTHING real is left it was a
                # pure unparseable leaked call → fall through to the synthesis nudge for a real answer
                cleaned = _strip_tool_markup(final)
                if not cleaned:
                    break
                yield from _emit_answer(cleaned)
                return
            # Non-suspect terminal round (no tool calls): this content IS the answer. Under LIVE_CONTENT it
            # already went out delta-by-delta as the model wrote it, so there is nothing left to send. With
            # LIVE_CONTENT=0 it was buffered and is emitted here, rendering after the timeline as before.
            if live_emitted:
                return
            yield from _emit_answer(final)
            return
        break                                    # empty / leaked-JSON → guaranteed synthesis below

    # GUARANTEE a clean prose answer (RETRY once if the model returns EMPTY — reasoning ate the budget).
    if _stop():
        return
    # A CODE turn that hit the turn/time CAP mid-sweep skips the natural-finish self-check, so give it a
    # code-specific synthesis nudge (completeness + severity-ranked findings) instead of the generic one —
    # else a capped audit ships an unranked partial dump.
    _is_code_turn = _has_code(trace)
    nudge(_CODE_SYNTH_NUDGE if _is_code_turn else _SYNTH_NUDGE)
    answered = False
    for _attempt in range(3):
        if _stop():
            return
        guard, slive = _LeakGuard(), []
        # A code audit forced to synthesize needs REASONING to rank/organize its findings (light=True gives a
        # flat dump). Reason on the FIRST attempt; fall back to light on retry (the empty-retry safety —
        # reasoning can eat the budget and return empty, which the retry loop already handles).
        _synth_light = not (_is_code_turn and _attempt == 0)
        for kind, data in stream("none", light=_synth_light):   # light = no thinking → model WRITES the answer
            if _stop():
                return
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                safe = guard.feed(data)              # LEAK-GUARDED: never stream leaked tool markup live
                if safe:
                    slive.append(safe)
                    yield {"type": "content", "delta": safe}
        streamed = "".join(slive).strip()
        leaked = guard.buffered().strip()
        # The model LEAKED a tool call as text in the synthesis round (MiniMax does this — often after a
        # 'I'll search…' preamble). Salvage it so the tool actually RUNS, feed the result back, and let it
        # compose a real answer next round — instead of the leak polluting the reply (why MiniMax used to
        # MISS + show '<tool_call>' garbage). Any clean preamble already streamed stays; the leak never does.
        if leaked and _attempt < 2:
            sc = _salvage_leaked(leaked)
            if sc:
                for c in sc:
                    if c.get("name") not in allowed_names:
                        record([c], ["This tool is not available for this turn. Use only the tools you were given."])
                        continue
                    # Route synthesis-round salvaged calls through the SAME stuck/cycle guard as the main
                    # path (F109) — a model that leaks the same call each synthesis round must NOT re-run
                    # the tool unbounded; no execution path may skip the loop guard.
                    sig = _call_sig(c["name"], c["arguments"])
                    seen_calls[sig] = seen_calls.get(sig, 0) + 1
                    _cyc = _is_cycling(call_history, sig)
                    call_history.append(sig)
                    if len(call_history) > 24:
                        call_history = call_history[-24:]
                    if seen_calls[sig] > STUCK_LIMIT or _cyc:
                        res = ("[LOOP GUARD] You are repeating a pattern of tool calls — the results will "
                               "not change. Do NOT repeat it. Write your final answer now using what you "
                               "already gathered.")
                    else:
                        res = ""
                        for ev in _exec(c["name"], _parse_args(c["arguments"]), trace):
                            if isinstance(ev, tuple) and ev[0] == "__result__":
                                res = ev[1]
                            else:
                                yield ev
                    record([c], [res])
                nudge(_SYNTH_NUDGE)
                continue
        if streamed:
            answered = True
            break
        if leaked and not _is_jsonish(leaked):
            if _looks_like_html(leaked):             # leaked dashboard HTML → render as a widget
                yield _html_widget_event(leaked)
                yield from _emit_answer("Here's the dashboard above — built from the data I pulled.")
                answered = True
                break
            cleaned = _strip_tool_markup(leaked)     # strip residual markup → emit whatever real prose remains
            if cleaned:
                yield from _emit_answer(cleaned)
                answered = True
                break
        nudge("Write the answer now in plain prose — be direct and use the data you already gathered. No JSON.")
    if not answered:
        # EXHAUSTED — this model produced no usable answer. Signal that on its OWN channel; do NOT emit it
        # as `content`. Emitting prose here meant the caller's `got` flag flipped True ("a model answered"),
        # its `if got: break` fired, and the 3-model FALLBACK CHAIN was skipped entirely — the user read
        # "I couldn't compose a clean summary" while two healthy models sat unused, with nothing logged
        # (`errored` stays False on this path, so it wasn't even a visible failure). Giving up and answering
        # must not look identical to the caller.
        # The caller (server.py agent lane) treats `exhausted` as "try the next model", and owns the
        # user-facing give-up text once the whole chain is spent — it already owns the other give-up
        # strings, so this adds no new user-visible surface. A caller that ignores this event simply gets a
        # silent turn instead of a misleading one.
        yield {"type": "exhausted",
               "detail": "no usable answer composed (tools may have errored or returned no data)"}
