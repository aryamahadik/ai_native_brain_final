"""narrative.py — the AI executive-summary pass (ADDITIVE, best-effort).

Reads the already-assembled, fully-grounded ReportSpec (section headers + their data)
and writes a premium, board-ready EXECUTIVE SUMMARY — the connective narrative a
JPMorgan / Morgan-Stanley analyst would open a report with. It ONLY arranges and
narrates the grounded structure; it never introduces a number, name, or cause that
isn't already in the spec.

Model: `config.GPTOSS_MODEL` — the chain primary (DeepSeek V4 Flash on DeepInfra, the ONE
brain — see brain/provider.py; the name is legacy, the dispatch is the single-model chain).
Self-contained call (mirrors server.py::_nvidia_complete, which funnels the same chain) so it
works in any thread without importing the server. Any failure (no key, 429, timeout, parse)
returns None → the report keeps all its deterministic sections, just without the AI intro.
"""



from brain.read.report import contract as C


_MAX_DIGEST = 8000   # chars of grounded facts fed to the model (Nemotron has 1M ctx; keep it focused)


def _digest_block(b):
    """A compact grounded summary of one block for the model's context."""
    if not isinstance(b, dict):
        return ""
    kind = b.get("kind")
    if kind == "prose":
        txt = (b.get("text") or "").strip()
        bl = b.get("bullets") or b.get("items") or []
        if not txt and isinstance(bl, list):
            txt = " · ".join(str(x) for x in bl[:6])
        return txt[:600]
    if kind == "kpi_row":
        parts = []
        for k in (b.get("kpis") or [])[:8]:
            if isinstance(k, dict):
                parts.append(f"{k.get('label')}: {k.get('value')}{('' if not k.get('unit') else ' ' + str(k.get('unit')))}")
        return "; ".join(parts)
    if kind == "ruled_out":
        parts = []
        for it in (b.get("items") or [])[:8]:
            if isinstance(it, dict):
                parts.append(f"{it.get('hypothesis')} [{it.get('assessment')}]")
        return "; ".join(parts)
    if kind == "chart":
        ch = b.get("chart") or {}
        series = (ch.get("data") or {}).get("series") or []
        pts = []
        for row in series[:8]:
            if isinstance(row, dict):
                vals = [str(v) for v in row.values()]
                pts.append(" ".join(vals))
        return f"{ch.get('type')} chart: " + "; ".join(pts)
    if kind == "evidence_table":
        return f"{len(b.get('rows') or [])} cited evidence rows"
    if kind == "coverage_strip":
        cov = b.get("coverage") or {}
        return cov.get("trust_line") or ""
    return ""


def _digest(initiative, spec):
    lines = [
        f"INITIATIVE: {initiative.get('name') or ''} ({initiative.get('human_id') or ''})",
        f"PRODUCT: {initiative.get('product_name') or '—'}",
        (f"CONFIDENCE: {initiative.get('confidence')}"
         + (f" ({initiative.get('confidence_pct')}%)" if initiative.get('confidence_pct') is not None else "")
         if initiative.get('confidence') else "CONFIDENCE: not yet assessed"),
        f"IMPACT: {initiative.get('impact') or 'medium'}",
        "",
        "SECTIONS (header → grounded data):",
    ]
    for sec in (spec.get("sections") or []):
        if not isinstance(sec, dict) or sec.get("id") == "exec-summary":
            continue
        title = sec.get("title") or sec.get("kind") or ""
        chunks = [d for d in (_digest_block(b) for b in (sec.get("blocks") or [])) if d]
        body = " — ".join(chunks)[:700]
        lines.append(f"- {title}: {body}" if body else f"- {title}")
    text = "\n".join(lines)
    return text[:_MAX_DIGEST]


_SYS = (
    "You are a senior analyst at a top investment bank (think JPMorgan or Morgan Stanley) "
    "writing the EXECUTIVE SUMMARY that opens a premium internal research report. You are given "
    "the report's already-verified, fully-grounded findings as a structured digest. Write a tight, "
    "authoritative executive summary of 2 to 4 short paragraphs.\n\n"
    "HARD RULES:\n"
    "- Ground every claim in the provided digest. NEVER invent a number, name, date, cause, metric, "
    "or recommendation that is not present in the digest.\n"
    "- Open with one bold lead sentence stating the core finding (wrap it in **double asterisks**).\n"
    "- Then cover: the situation/root cause, the measured impact, and the recommended direction — "
    "only using what the digest supports.\n"
    "- Board-ready tone: precise, confident, plain, no hype, no filler, no bullet lists.\n"
    "- Output ONLY the executive-summary prose (Markdown). No title, no headings, no preamble."
)


def _openrouter_complete(messages, max_tokens=900, timeout=90.0):
    """Executive-summary generation — funnels through the product fallback chain
    (`brain.llm_core.call_llm_with_fallback`, which runs on the ONE model —
    deepseek-v4-flash / DeepInfra; retry, never swap). Reasoning is disabled for this
    straight writing task so the trace doesn't leak into `content` and the full token
    budget goes to the answer. Returns '' on miss."""
    try:
        from brain import llm_core
    except Exception as e:
        print(f"[reports.narrative] llm_core unavailable: {e}")
        return ""
    try:
        return llm_core.call_llm_with_fallback(
            messages,
            max_tokens=max_tokens,
            reasoning_effort="none",               # writing task — skip thinking (honored through the product-effort pin)
            json_mode=False,
            temperature=0.2,
            top_p=1.0,
            timeout=timeout,
        )
    except llm_core.LLMCoreError as e:
        print(f"[reports.narrative] chain exhausted: {e}")
        return ""


def executive_summary(initiative, spec):
    """Return an 'exec-summary' prose Section (or None on any failure)."""
    digest = _digest(initiative or {}, spec or {})
    if not digest.strip():
        return None
    msgs = [{"role": "system", "content": _SYS},
            {"role": "user", "content": f"REPORT DIGEST:\n\n{digest}\n\nWrite the executive summary now."}]
    text = _openrouter_complete(msgs)
    text = (text or "").strip()
    # Strip any leaked heading line the model may add despite instructions.
    if text.lower().startswith("executive summary"):
        text = text.split("\n", 1)[1].strip() if "\n" in text else ""
    if len(text) < 40:
        return None
    blk = C.block("exec-summary-body", "prose", text=text, layer=1)
    return C.section("exec-summary", "prose", "Executive summary", [blk], layer=1,
                     reason="An analyst's board-ready synthesis of the findings below.")
