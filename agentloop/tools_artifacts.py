"""Phase 2 agent tools — visualization + elicitation (the PM "show me" payoff).

- show_widget: the model authors a self-contained HTML/SVG DASHBOARD (KPI tiles, funnel bars, charts,
  tables) grounded in the numbers it just retrieved, and it renders inline in the chat inside a
  SANDBOXED iframe. The iframe sandbox (allow-scripts, NO allow-same-origin) + a strict CSP are the
  security boundary (enforced frontend-side); here we only cap size + shape the event.
- ask_user_input: the model asks 1-3 tappable scoping questions; the user taps an option and that becomes
  the next turn. Use ONLY when the answer truly isn't inferable from context.

Both are PURE event emitters (yield a render event + a model-facing result), so they need no server/DB
deps and stay import-safe. write_artifact/read_artifact (which need a thread + the DB) are registered
server-side.
"""
import hashlib
import json
import re

from . import registry

WIDGET_MAX_CHARS = 200_000     # a rich dashboard fits; guards a runaway payload (the iframe also caps height)

# DEFENSE-IN-DEPTH sanitization of model-authored raw html/svg (SEC-032-be). The PRIMARY XSS boundary
# is and MUST REMAIN the frontend's sandboxed iframe (sandbox="allow-scripts" only — opaque origin, no
# parent/cookie/localStorage access) + strict CSP (default-src 'none'). That frontend sandbox+CSP is a
# HARD INVARIANT — do not relax it. This backend pass is a secondary net: strip <script> blocks and
# inline event handlers / javascript: URLs before the payload ever leaves the server, so a stored or
# relayed widget can't carry obvious active content even if a future renderer weakens the sandbox.
_SCRIPT_RX = re.compile(r"<script\b[^>]*>.*?</script\s*>", re.I | re.S)
_SCRIPT_OPEN_RX = re.compile(r"<script\b[^>]*>", re.I)          # an unclosed/dangling <script ...>
_ON_ATTR_RX = re.compile(r"(?i)\son[a-z0-9_-]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)")
_JS_URI_RX = re.compile(r"(?i)javascript\s*:")


def _sanitize_widget_markup(code):
    """Strip <script> blocks, on*= handlers, and javascript: URIs from raw html/svg (defensive)."""
    if not isinstance(code, str):
        return code
    code = _SCRIPT_RX.sub("", code)
    code = _SCRIPT_OPEN_RX.sub("", code)
    code = _ON_ATTR_RX.sub("", code)
    code = _JS_URI_RX.sub("", code)
    return code


def _hid(prefix, text):
    return prefix + hashlib.sha1((text or "").encode("utf-8", "ignore")).hexdigest()[:10]


def _show_widget(args, trace):
    title = (args.get("title") or "Dashboard").strip()[:120]
    # PREFERRED path: a STRUCTURED spec (KPIs/bars/table) the frontend renders with the polished design
    # system — far easier for the model than authoring HTML, and always beautiful + on-theme.
    spec = args.get("spec")
    if isinstance(spec, dict) and (spec.get("kpis") or spec.get("bars") or spec.get("table") or spec.get("title")):
        if title == "Dashboard" and spec.get("title"):
            title = str(spec["title"])[:120]
        trace.append(("show_widget", "spec:" + title))
        yield {"type": "widget", "widget": {"id": _hid("w", json.dumps(spec, sort_keys=True, default=str)),
                                            "title": title, "kind": "spec", "spec": spec}}
        yield ("__result__", f"Rendered the '{title}' dashboard. Now give the user the one-line takeaway in "
                             f"prose; do NOT repeat the data.")
        return
    html = (args.get("html") or args.get("svg") or args.get("content") or "")
    if not isinstance(html, str) or not html.strip():
        yield ("__result__", "show_widget needs either a `spec` (kpis/bars/table) or non-empty `html`.")
        return
    if len(html) > WIDGET_MAX_CHARS:
        html = html[:WIDGET_MAX_CHARS]
    # render mode: bare SVG vs an HTML document (the frontend wraps SVG; HTML may embed inline SVG)
    kind = "svg" if html.lstrip().lower().startswith("<svg") else "html"
    # Defensive backend sanitization (SEC-032-be) — strip <script>/on*=/javascript: from the raw markup
    # BEFORE emitting. The frontend iframe sandbox + CSP remain the hard XSS invariant; this is a net.
    html = _sanitize_widget_markup(html)
    trace.append(("show_widget", title))
    # The frontend renders this in a sandboxed iframe (srcDoc, allow-scripts only, CSP no-network) with
    # the app's design tokens injected, plus a postMessage 'sendPrompt' bridge for click-to-drill-down.
    yield {"type": "widget", "widget": {"id": _hid("w", title + html), "title": title,
                                        "kind": kind, "code": html}}
    yield ("__result__", f"Rendered the '{title}' visual for the user. Briefly tell them what it shows + the "
                         f"key takeaway; do NOT repeat the raw HTML.")


def _ask_user_input(args, trace):
    qs = args.get("questions") or []
    clean = []
    for i, q in enumerate(qs[:3]):
        if not isinstance(q, dict):
            continue
        opts = []
        for o in (q.get("options") or [])[:4]:
            if isinstance(o, dict) and o.get("label"):
                lbl = str(o["label"])[:80]
                opts.append({"label": lbl, "value": str(o.get("value") or lbl)[:200],
                             "description": str(o.get("description") or "")[:160]})
            elif isinstance(o, str):
                opts.append({"label": o[:80], "value": o[:200], "description": ""})
        prompt = str(q.get("question") or q.get("prompt") or "").strip()
        if prompt and len(opts) >= 2:
            clean.append({"id": f"q{i}", "prompt": prompt[:240],
                          "header": str(q.get("header") or "")[:24], "options": opts})
    if not clean:
        yield ("__result__", "ask_user_input needs 1-3 questions, each with 2-4 options. Skipped — just ask "
                             "in prose or proceed with your best assumption instead.")
        return
    trace.append(("ask_user_input", f"{len(clean)} question(s)"))
    eid = _hid("e", "".join(c["prompt"] for c in clean))
    yield {"type": "elicit", "elicit": {"id": eid, "questions": clean}}
    yield ("__result__", "Showed the user tappable options. STOP here and wait — their selection arrives as "
                         "the next message; do not call more tools or guess their answer now.")


def register_all():
    registry.register(
        "show_widget",
        description=(
            "Render a polished, themed DASHBOARD inline for the user from data you ALREADY retrieved. "
            "PREFER the structured `spec` (you just give the data — KPIs, bars, table — and it's rendered "
            "beautifully; no HTML to write). Example spec: {\"title\":\"Stripe Charges by Status\","
            "\"subtitle\":\"200 charges\",\"kpis\":[{\"label\":\"Succeeded\",\"value\":\"53\",\"tone\":\"ok\","
            "\"sub\":\"76%\"},{\"label\":\"Failed\",\"value\":\"17\",\"tone\":\"bad\",\"sub\":\"24%\"}],"
            "\"bars\":[{\"label\":\"succeeded\",\"value\":53,\"tone\":\"ok\"},{\"label\":\"failed\",\"value\":17,"
            "\"tone\":\"bad\"}],\"table\":{\"columns\":[\"Status\",\"Count\"],\"rows\":[[\"succeeded\",\"53\"],"
            "[\"failed\",\"17\"]]}}. tone ∈ ok(green)/bad(red)/accent/warn. EVERY value MUST come from a "
            "tool result — never invent. Use `html` only for a custom layout the spec can't express."),
        parameters={"type": "object",
                    "properties": {
                        "title": {"type": "string", "description": "Short dashboard title."},
                        "spec": {"type": "object", "description": "Structured dashboard (PREFERRED).",
                                 "properties": {
                                     "title": {"type": "string"}, "subtitle": {"type": "string"},
                                     "kpis": {"type": "array", "items": {"type": "object", "properties": {
                                         "label": {"type": "string"}, "value": {"type": "string"},
                                         "tone": {"type": "string", "enum": ["ok", "bad", "accent", "warn"]},
                                         "sub": {"type": "string"}}}},
                                     "bars": {"type": "array", "items": {"type": "object", "properties": {
                                         "label": {"type": "string"}, "value": {"type": "number"},
                                         "tone": {"type": "string", "enum": ["ok", "bad", "warn"]}}}},
                                     "table": {"type": "object", "properties": {
                                         "columns": {"type": "array", "items": {"type": "string"}},
                                         "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}}}},
                                     "note": {"type": "string"}}},
                        "html": {"type": "string", "description": "Advanced: a self-contained HTML document "
                                 "(use the .dash/.kpi/.bars/.tbl classes; never set your own colors)."}},
                    "required": ["title"]},
        handler=_show_widget)

    registry.register(
        "ask_user_input",
        description=("Ask the user 1-3 quick, tappable multiple-choice questions to scope an ambiguous "
                     "request (which funnel? which window? which integrations?). Use SPARINGLY — only when "
                     "the answer genuinely can't be inferred from the conversation or the data. After "
                     "calling it, STOP and wait for the user's tap."),
        parameters={"type": "object",
                    "properties": {"questions": {"type": "array", "items": {
                        "type": "object",
                        "properties": {
                            "question": {"type": "string"},
                            "header": {"type": "string", "description": "≤12-char chip label."},
                            "options": {"type": "array", "items": {
                                "type": "object",
                                "properties": {"label": {"type": "string"}, "description": {"type": "string"}},
                                "required": ["label"]}}},
                        "required": ["question", "options"]}}},
                    "required": ["questions"]},
        handler=_ask_user_input)
