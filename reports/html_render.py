"""html_render.py — a stored report (ReportSpec) → a premium, McKinsey-grade print HTML document.

The PDF's source markup, modeled on a top-tier consulting/banking research report:
  • a full-bleed COVER with generative initiative-themed artwork + a serif title,
  • a THESIS page (the AI executive summary as a large serif statement),
  • a CONTENTS page with per-chapter art thumbnails,
  • full-bleed CHAPTER OPENERS (art + a big serif chapter title) grouping the sections,
  • editorial SECTION pages: numbered, serif leads, stat callouts, charts, sidebars,
  • disclosures + a running footer.

The artwork (reports/artwork.py) is GENERATED + seeded per initiative+version, so every
report looks visually distinct and premium. Pure Python (runs in the PDF subprocess).

Entry point: `render_report_html(report, logo_data_uri=None) -> str`.
"""

import html
import re

from . import charts_svg
from . import artwork


def esc(v):
    return html.escape(str(v if v is not None else ""))


# ── tiny Markdown subset (bold / inline code / bullet lists / paragraphs) ──
def _inline(text):
    t = esc(text)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"`([^`]+?)`", r'<code>\1</code>', t)
    return t


def md(text):
    if not text:
        return ""
    lines = str(text).replace("\r", "").split("\n")
    out, buf, ul = [], [], []

    def flush_p():
        if buf:
            out.append("<p>" + "<br/>".join(_inline(x) for x in buf) + "</p>")
            buf.clear()

    def flush_ul():
        if ul:
            out.append("<ul>" + "".join(f"<li>{_inline(x)}</li>" for x in ul) + "</ul>")
            ul.clear()

    for ln in lines:
        s = ln.strip()
        if not s:
            flush_p(); flush_ul(); continue
        m = re.match(r"^[-*]\s+(.*)$", s)
        if m:
            flush_p(); ul.append(m.group(1))
        else:
            flush_ul(); buf.append(s)
    flush_p(); flush_ul()
    return "".join(out)


_CONF = {
    "high": ("High confidence", "#2f855a", "#e6f4ea"),
    "medium": ("Medium confidence", "#b7791f", "#fbf1de"),
    "low": ("Low confidence", "#c05621", "#fbe9df"),
    "unverifiable": ("Unverifiable", "#8a8681", "#f0ede8"),
}


def _conf_pill(conf):
    if not isinstance(conf, dict) or not conf.get("level"):
        return ""
    label, fg, bg = _CONF.get(conf.get("level"), _CONF["unverifiable"])
    score = conf.get("score")
    pct = f' <span class="rpt-pill-pct">{round(float(score) * 100)}%</span>' if isinstance(score, (int, float)) else ""
    return f'<span class="rpt-pill" style="color:{fg};background:{bg}">{esc(label)}{pct}</span>'


_INTENT = {"bad": "#c53030", "good": "#2f855a", "warn": "#b7791f", "warning": "#b7791f", "neutral": "var(--acc)"}


# ── block renderers ────────────────────────────────────────────────────────────────
def _blk_prose(b):
    parts = []
    if b.get("role") == "verdict" and b.get("headline"):
        parts.append(f'<p class="rpt-verdict">{_inline(b.get("headline"))}</p>')
    elif b.get("title"):
        parts.append(f'<p class="rpt-blk-title">{_inline(b.get("title"))}</p>')
    if b.get("text"):
        parts.append(f'<div class="rpt-prose">{md(b.get("text"))}</div>')
    bl = b.get("bullets") or b.get("items")
    if isinstance(bl, list) and bl and not b.get("text"):
        parts.append("<ul class='rpt-prose'>" + "".join(f"<li>{_inline(x)}</li>" for x in bl) + "</ul>")
    return "".join(parts)


def _blk_kpis(b):
    """KPI band — big serif numbers in the McKinsey stat-callout style."""
    kpis = [k for k in (b.get("kpis") or []) if isinstance(k, dict)]
    if not kpis:
        return ""
    tiles = []
    for k in kpis:
        color = _INTENT.get(k.get("intent"), "var(--acc)")
        val = k.get("value")
        numeric = isinstance(val, (int, float)) and not isinstance(val, bool)
        val_s = f"{val:,}" if numeric else esc(val)
        ncls = "rpt-stat-n" if (numeric or len(str(val or "")) <= 9) else "rpt-stat-n rpt-stat-n--text"
        unit = k.get("unit")
        inline_unit = f'<span class="rpt-stat-u">{esc(unit)}</span>' if unit and len(str(unit)) <= 2 else ""
        cap_unit = esc(unit) if unit and len(str(unit)) > 2 else ""
        delta = k.get("delta")
        delta_html = f'<span class="rpt-stat-d" style="color:{color}">{("+" if isinstance(delta,(int,float)) and delta>0 else "")}{esc(delta)}{"%" if isinstance(delta,(int,float)) else ""}</span>' if delta not in (None, "") else ""
        cap = esc(k.get("label"))
        if cap_unit:
            cap = f"{cap} · {cap_unit}"
        tiles.append(
            f'<div class="rpt-stat"><div class="{ncls}" style="color:{color}">{val_s}{inline_unit}{delta_html}</div>'
            f'<div class="rpt-stat-c">{cap}</div></div>'
        )
    return f'<div class="rpt-stats">{"".join(tiles)}</div>'


def _blk_chart(b):
    svg = charts_svg.chart_to_html(b.get("chart") or {})
    if not svg:
        return ""
    cap = f'<figcaption class="rpt-fig-cap">{esc(b.get("title"))}</figcaption>' if b.get("title") else ""
    return f'<figure class="rpt-figure">{svg}{cap}</figure>'


_ASSESS = {"ruled_out": ("Ruled out", "#8a8681", "#f0ede8", True),
           "possible": ("Possible", "#b7791f", "#fbf1de", False),
           "likely": ("Likely", "#2f855a", "#e6f4ea", False)}


def _blk_ruled_out(b):
    items = [i for i in (b.get("items") or []) if isinstance(i, dict)]
    if not items:
        return ""
    rows = []
    for it in items:
        label, fg, bg, strike = _ASSESS.get(it.get("assessment"), _ASSESS["possible"])
        h = esc(it.get("hypothesis"))
        style = "text-decoration:line-through;color:#8a8681" if strike else ""
        why = f'<div class="rpt-ro-why">{_inline(it.get("why"))}</div>' if it.get("why") else ""
        rows.append(
            f'<div class="rpt-ro-item"><div class="rpt-ro-head"><span class="rpt-ro-hyp" style="{style}">{h}</span>'
            f'<span class="rpt-pill" style="color:{fg};background:{bg}">{label}</span></div>{why}</div>'
        )
    return f'<div class="rpt-ro">{"".join(rows)}</div>'


def _blk_evidence(b):
    rows = [r for r in (b.get("rows") or []) if isinstance(r, dict)]
    if not rows:
        return ""
    body = []
    for r in rows[:40]:
        ent = "✓" if r.get("entail_icon") in ("check", "entailed", True) else ("~" if r.get("nli_score") else "·")
        body.append(
            f'<tr><td class="rpt-mono">{esc(r.get("ref"))}</td><td>{esc(r.get("claim"))}</td>'
            f'<td class="rpt-mono">{esc(r.get("integration") or "—")}</td>'
            f'<td class="rpt-mono">{esc(r.get("timestamp") or "—")}</td>'
            f'<td class="rpt-center">{ent}</td></tr>'
        )
    return ('<table class="rpt-tbl"><thead><tr><th>Ref</th><th>Claim</th><th>Source</th>'
            f'<th>When</th><th>Entailed</th></tr></thead><tbody>{"".join(body)}</tbody></table>')


def _blk_caveats(b):
    cards = [c for c in (b.get("cards") or b.get("items") or []) if isinstance(c, dict)]
    if not cards:
        return ""
    out = []
    for c in cards:
        title = esc(c.get("title") or "Caveat")
        body = _inline(c.get("body") or c.get("text") or "")
        out.append(f'<div class="rpt-caveat"><div class="rpt-caveat-t">{title}</div><div class="rpt-caveat-b">{body}</div></div>')
    return "".join(out)


def _blk_actions(b):
    acts = [a for a in (b.get("actions") or []) if isinstance(a, dict)]
    if not acts:
        return ""
    items = "".join(f'<li>{esc(a.get("label"))}</li>' for a in acts if a.get("label"))
    return f'<ol class="rpt-actions">{items}</ol>' if items else ""


def _blk_coverage(b):
    cov = b.get("coverage") or {}
    contributed = [c for c in (cov.get("contributed") or []) if isinstance(c, dict)]
    trust = cov.get("trust_line")
    chips = "".join(
        f'<span class="rpt-cov-chip"><b>{esc(c.get("integration"))}</b> {esc(c.get("count"))}</span>'
        for c in contributed
    )
    trust_html = f'<div class="rpt-cov-trust">{esc(trust)}</div>' if trust else ""
    if not chips and not trust_html:
        return ""
    return f'{trust_html}<div class="rpt-cov">{chips}</div>'


def _short_dt(v):
    s = str(v or "").strip()
    if not s:
        return ""
    if "T" in s:                       # ISO timestamp → date only (drop the noisy time)
        return s.split("T", 1)[0]
    if len(s) >= 10 and s[4:5] == "-" and s[7:8] == "-":
        return s[:10]
    return s


def _blk_timeline(b):
    events = [e for e in (b.get("events") or []) if isinstance(e, dict)]
    if not events:
        return _blk_chart(b)
    rows = []
    for e in events[:40]:
        rows.append(
            f'<div class="rpt-tl-row"><div class="rpt-tl-when rpt-mono">{esc(_short_dt(e.get("when") or e.get("time")))}</div>'
            f'<div class="rpt-tl-dot"></div><div class="rpt-tl-body"><span class="rpt-tl-label">{esc(e.get("label"))}</span>'
            f'<span class="rpt-tl-src rpt-mono">{esc(e.get("source") or "")}</span></div></div>'
        )
    return f'<div class="rpt-tl">{"".join(rows)}</div>'


def _blk_causal(b):
    lanes = [l for l in (b.get("lanes") or []) if isinstance(l, dict)]
    if lanes:
        out = []
        for l in lanes:
            steps = [esc(s.get("label") if isinstance(s, dict) else s) for s in (l.get("nodes") or l.get("steps") or [])]
            chain = ' <span class="rpt-arrow">→</span> '.join(s for s in steps if s)
            out.append(f'<div class="rpt-lane"><span class="rpt-lane-name">{esc(l.get("label") or l.get("name") or "")}</span>'
                       f'<span class="rpt-lane-chain">{chain}</span></div>')
        return f'<div class="rpt-causal">{"".join(out)}</div>'
    nodes = [n for n in (b.get("nodes") or []) if isinstance(n, dict)]
    if nodes:
        chain = ' <span class="rpt-arrow">→</span> '.join(esc(n.get("label")) for n in nodes if n.get("label"))
        return f'<div class="rpt-causal"><div class="rpt-lane-chain">{chain}</div></div>'
    return ""


_RENDER = {
    "prose": _blk_prose, "kpi_row": _blk_kpis, "chart": _blk_chart, "ruled_out": _blk_ruled_out,
    "evidence_table": _blk_evidence, "caveats": _blk_caveats, "actions": _blk_actions,
    "coverage_strip": _blk_coverage, "timeline": _blk_timeline, "causal_chain": _blk_causal,
}


def _render_block(b):
    if not isinstance(b, dict):
        return ""
    fn = _RENDER.get(b.get("kind"))
    return fn(b) if fn else _blk_prose(b)


# Blocks that SPAN both columns (need full width AND can split across pages without looking broken:
# stat grids, wide tables, coverage). Charts + timeline FLOW inside a column instead — so a block
# that doesn't fit moves to the next COLUMN (never leaving a whole page empty).
_WIDE = {"kpi_row", "evidence_table", "coverage_strip"}


def _render_section(sec, num, sidebar=False):
    """Emit a section as a flat sequence of column-flow items: a full-width HEADER, then each
    block either FLOWING in the two columns (prose, cards) or SPANNING both (stats, charts,
    tables). All items are direct children of the .rpt-flow multi-column container."""
    if not isinstance(sec, dict):
        return ""
    parts = []
    for b in (sec.get("blocks") or []):
        h = _render_block(b)
        if not h or not h.strip():
            continue
        wide = (b.get("kind") in _WIDE) or (b.get("kind") == "prose" and b.get("role") == "verdict")
        parts.append((wide, h))
    if not parts:
        return ""
    reason = f'<div class="rpt-sec-reason">{esc(sec.get("reason"))}</div>' if sec.get("reason") else ""
    if sidebar:
        body = "".join(h for _, h in parts)
        return (
            f'<div class="rpt-span"><aside class="rpt-sidebar"><div class="rpt-side-h">{esc(sec.get("title") or "")}</div>'
            f'{reason}<div class="rpt-side-body">{body}</div></aside></div>'
        )
    conf = _conf_pill(sec.get("confidence"))
    provlist = [p for p in (sec.get("provenance") or []) if p]
    prov = ('<span class="rpt-sec-prov">' + " · ".join(esc(p) for p in provlist[:6]) + "</span>") if provlist else ""
    head = (
        f'<div class="rpt-sec-head"><span class="rpt-sec-num">{num:02d}</span>'
        f'<div class="rpt-sec-titles"><h3 class="rpt-sec-title">{esc(sec.get("title") or "")}</h3>{reason}</div>'
        f'<div class="rpt-sec-meta">{conf}{prov}</div></div>'
    )
    items = "".join((f'<div class="rpt-span">{h}</div>' if wide else h) for wide, h in parts)
    return head + items


# ── chapter grouping (McKinsey "trend group" structure) ─────────────────────────────
_CHAPTERS = [
    {"key": "summary", "title": "The Finding", "kicker": "Executive synthesis",
     "ids": ["exec-summary", "verdict-sticky", "verdict-headline", "tldr", "problem-statement"]},
    {"key": "impact", "title": "Impact & Evidence", "kicker": "What the data shows",
     "ids": ["kpis", "tracking-metric", "measure-trend", "timeline", "causal", "evidence",
             "territory-eng", "territory-observability", "territory-analytics", "territory-finance",
             "territory-voice", "impact"]},
    {"key": "decision", "title": "Hypotheses & Decision", "kicker": "From cause to course of action",
     "ids": ["hypotheses", "solutions", "clusters", "source-mix"]},
    {"key": "method", "title": "Methodology & Sources", "kicker": "Coverage, caveats, provenance",
     "ids": ["attached-files", "ruled-out", "caveats", "actions", "coverage", "appendix"]},
]
_ROMAN = ["", "I", "II", "III", "IV", "V", "VI"]
# sections rendered as a grey SIDEBAR box rather than a full section (supporting detail)
_SIDEBAR_IDS = {"coverage", "appendix"}


def _group_chapters(sections):
    by_id = {}
    order = []
    for s in sections:
        sid = s.get("id")
        by_id.setdefault(sid, []).append(s)
        order.append(sid)
    used = set()
    chapters = []
    for ch in _CHAPTERS:
        secs = []
        for sid in ch["ids"]:
            for s in by_id.get(sid, []):
                secs.append(s)
                used.add(id(s))
        if secs:
            chapters.append({**ch, "sections": secs})
    # any section not claimed by a chapter → append to the last chapter
    leftovers = [s for s in sections if id(s) not in used]
    if leftovers:
        if chapters:
            chapters[-1]["sections"].extend(leftovers)
        else:
            chapters.append({"key": "report", "title": "Report", "kicker": "", "sections": leftovers})
    return chapters


# ── page builders ───────────────────────────────────────────────────────────────────
def _cover(meta, theme, logo_data_uri):
    art = artwork.art(theme, "cover", 850, 1100, motif=theme.get("cover_motif"),
                      data=meta.get("_art_data"))
    side = theme.get("cover_side", "left")
    logo = (f'<img class="rpt-cv-logo" src="{logo_data_uri}" alt="Atmosphor"/>'
            if logo_data_uri else '<div class="rpt-cv-word">ATMOSPHOR</div>')
    date = (meta.get("regenerated_at") or meta.get("generated_at") or "")[:10]
    return (
        f'<div class="rpt-sheet rpt-bleed rpt-cover rpt-cover--{side}" style="background:{theme["pal"]["bg"][1]}">'
        f'<div class="rpt-cover-art">{art}</div>'
        f'<div class="rpt-cover-fg">'
        f'<div class="rpt-cover-top">{logo}<span class="rpt-cover-conf">CONFIDENTIAL · INTERNAL</span></div>'
        f'<div class="rpt-cover-block">'
        f'<div class="rpt-cover-eyebrow">Initiative Investigation Report</div>'
        f'<h1 class="rpt-cover-title">{esc(meta.get("name") or "Untitled initiative")}</h1>'
        f'<div class="rpt-cover-sub">{esc(date)}{" · " + esc(meta.get("human_id")) if meta.get("human_id") else ""}'
        f'{" · " + esc(meta.get("product_name")) if meta.get("product_name") else ""}</div>'
        f'</div></div></div>'
    )


def _first_sentences(text, n=2, cap=420):
    """A punchy thesis excerpt — the first n sentences, cut at a word boundary (never mid-word)."""
    t = re.sub(r"\*\*", "", text or "").strip()
    parts = re.split(r"(?<=[.!?])\s+", t)
    out = " ".join(parts[:n]).strip()
    if len(out) > cap:
        out = out[:cap].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return out


def _thesis(meta, theme, exec_text):
    pal = theme["pal"]
    owner = (meta.get("owner") or {}).get("name") if isinstance(meta.get("owner"), dict) else ""
    conf = meta.get("confidence") or "medium"
    line = f'{conf.title()} confidence' + (f' · {meta.get("confidence_pct")}%' if meta.get("confidence_pct") else "")
    # a distilled, punchy opening statement (the FULL summary still appears as the first section)
    lead = _first_sentences(exec_text, n=2, cap=440) if exec_text else (meta.get("name") or "")
    byline = f'<div class="rpt-thesis-by">Prepared by {esc(owner)}</div>' if owner else ""
    tint = artwork._rgba(pal["accent"], 0.10)
    return (
        f'<div class="rpt-sheet rpt-thesis">'
        f'<div class="rpt-thesis-bg" style="background:{tint}"></div>'
        f'<div class="rpt-thesis-inner">'
        f'<div class="rpt-thesis-kicker" style="color:{pal["accent"]}">The finding</div>'
        f'<p class="rpt-thesis-lead" style="color:{pal["accent"]}">{_inline(lead)}</p>'
        f'<div class="rpt-thesis-meta">{esc(line)} · {esc((meta.get("impact") or "medium").title())} impact · '
        f'{esc(meta.get("signals") or 0)} grounded signals</div>{byline}'
        f'</div></div>'
    )


def _contents(chapters, theme):
    rows = []
    n = 1
    for ci, ch in enumerate(chapters, 1):
        thumb = artwork.art(theme, f"thumb-{ch['key']}", 240, 96,
                            motif=theme["motifs"][ci % len(theme["motifs"])])
        subs = []
        for s in ch["sections"]:
            if not s.get("title"):
                continue
            subs.append(f'<li><span class="rpt-toc-num">{n:02d}</span><span>{esc(s.get("title"))}</span></li>')
            n += 1
        if not subs:
            continue
        rows.append(
            f'<div class="rpt-toc-ch"><div class="rpt-toc-thumb">{thumb}</div>'
            f'<div class="rpt-toc-chbody"><div class="rpt-toc-chnum">{_ROMAN[ci] if ci < len(_ROMAN) else ci}</div>'
            f'<div class="rpt-toc-chtitle">{esc(ch["title"])}</div>'
            f'<ol class="rpt-toc-list">{"".join(subs)}</ol></div></div>'
        )
    return f'<div class="rpt-sheet rpt-toc"><h2 class="rpt-h1">Contents</h2>{"".join(rows)}</div>'


def _chapter_opener(ch, idx, theme):
    art = artwork.art(theme, f"chapter-{ch['key']}", 850, 1100,
                      motif=theme["motifs"][(idx + 1) % len(theme["motifs"])])
    num = _ROMAN[idx] if idx < len(_ROMAN) else str(idx)
    return (
        f'<div class="rpt-sheet rpt-bleed rpt-chapter" style="background:{theme["pal"]["bg"][1]}">'
        f'<div class="rpt-cover-art">{art}</div>'
        f'<div class="rpt-chapter-fg">'
        f'<div class="rpt-chapter-num">{num}</div>'
        f'<h2 class="rpt-chapter-title">{esc(ch["title"])}</h2>'
        f'<div class="rpt-chapter-kicker">{esc(ch.get("kicker") or "")}</div>'
        f'</div></div>'
    )


def render_report_html(report, logo_data_uri=None):
    report = report or {}
    meta = report.get("meta") if isinstance(report.get("meta"), dict) else {}
    spec = report.get("spec") if isinstance(report.get("spec"), dict) else {}
    sections = [s for s in (spec.get("sections") or []) if isinstance(s, dict)]

    # theme (palette + motifs + layout) seeded per initiative+version
    seed = artwork.seed_for(meta.get("initiative_id"), meta.get("version"))
    theme = artwork.choose_theme(seed, category=meta.get("category"), data=None)
    pal = theme["pal"]
    charts_svg.set_accent(pal["accent"])   # theme the PDF charts to the report palette

    # art data hints (so the artwork "relates" to the initiative)
    cov = spec.get("coverage") or {}
    bars = []
    for s in sections:
        if s.get("id") == "source-mix":
            for blk in s.get("blocks") or []:
                series = ((blk.get("chart") or {}).get("data") or {}).get("series") or []
                bars = [x.get("value") for x in series if isinstance(x, dict) and isinstance(x.get("value"), (int, float))]
    meta["_art_data"] = {"signals": meta.get("signals") or 0,
                         "integrations": len(cov.get("contributed") or []),
                         "bars": bars}

    # the exec summary text (for the thesis page)
    exec_text = ""
    for s in sections:
        if s.get("id") == "exec-summary":
            for blk in s.get("blocks") or []:
                if blk.get("text"):
                    exec_text = blk["text"]
                    break

    chapters = _group_chapters(sections)

    # ── assemble the document ──
    pieces = [_cover(meta, theme, logo_data_uri)]
    if exec_text:
        pieces.append(_thesis(meta, theme, exec_text))
    pieces.append(_contents(chapters, theme))

    n = 1
    for ci, ch in enumerate(chapters, 1):
        # a chapter is worth an opener when it holds ≥1 renderable section
        rendered = []
        for s in ch["sections"]:
            html_sec = _render_section(s, n, sidebar=(s.get("id") in _SIDEBAR_IDS))
            if html_sec:
                rendered.append(html_sec)
                n += 1
        if not rendered:
            continue
        pieces.append(_chapter_opener(ch, ci, theme))
        pieces.append(f'<div class="rpt-sheet rpt-chapter-body"><div class="rpt-flow">{"".join(rendered)}</div></div>')

    # disclosures footer page furniture (in-flow)
    disc = (
        f'<div class="rpt-disclosure">'
        f'<div class="rpt-disc-rule" style="background:{pal["accent"]}"></div>'
        f'<div class="rpt-disc-body"><b>Atmosphor · Company Brain.</b> This report was assembled from the '
        f'workspace\'s connected data and the investigation that generated initiative '
        f'{esc(meta.get("human_id") or "")}. Every figure traces to a grounded source; causal statements '
        f'are evidence-backed hypotheses, not asserted facts. Confidential — internal use only. '
        f'Generated {esc((meta.get("regenerated_at") or meta.get("generated_at") or "")[:10])}'
        f'{" · v" + str(meta.get("version")) if meta.get("version") else ""}.</div></div>'
    )
    pieces.append(disc)

    css = _CSS.replace("__ACC__", pal["accent"]).replace("__ACC_SOFT__", artwork._rgba(pal["accent"], 0.10))
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{css}</style></head>'
            f'<body>{"".join(pieces)}</body></html>')


_CSS = r"""
:root{ --acc:__ACC__; --acc-soft:__ACC_SOFT__; --ink:#16130f; --ink2:#413d37; --ink3:#7c7871;
  --hair:#e5e0d8; --paper:#ffffff; --wash:#f6f3ee; }
*{ box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
/* DEFAULT page = full-bleed (margin:0) — reliable in Chromium. CONTENT pages ADD margins via a
   named page (adding margins applies reliably; zeroing a named page's bottom margin does NOT). */
@page{ size:8.5in 11in; margin:0; }
@page content{ margin:0.66in 0.62in 0.6in; }
html,body{ margin:0; padding:0; background:var(--paper); color:var(--ink);
  font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif; font-size:10pt; line-height:1.55; }
.rpt-mono{ font-family:'IBM Plex Mono','SF Mono',Menlo,monospace; }
code{ font-family:'IBM Plex Mono','SF Mono',Menlo,monospace; font-size:.9em; background:var(--wash); padding:1px 4px; border-radius:3px; }
strong{ font-weight:650; color:var(--ink); }
.rpt-h1{ font-family:Georgia,'Times New Roman',serif; font-weight:600; font-size:30pt; letter-spacing:-.01em; margin:0 0 30px; }

.rpt-sheet{ }
/* Full-bleed pages: the `bleed` named page zeroes the margin so the art reaches every edge.
   width/height are 100% of that margin-0 page (not fixed inches) so any Chromium page-box rounding
   can't leave a strip. */
/* NB: some multi-page reports render the bleed page box a hair short (a ~0.6in bottom strip) — a
   Chromium fragmentation quirk. So the ART is positioned to OVERFLOW ~1in past the bleed box's
   bottom, with overflow:visible, so it always paints down to the real physical page edge (the page
   box clips the excess). The absolutely-positioned art can't create a phantom page. */
.rpt-bleed{ break-before:page; break-after:page; position:relative;
  width:100%; height:11in; overflow:visible; color:#fff; }
.rpt-toc, .rpt-chapter-body{ page:content; break-before:page; }

/* ── COVER ── */
.rpt-cover-art{ position:absolute; top:0; left:0; right:0; bottom:-1.6in; }
.rpt-cover-art .rpt-art{ width:100%; height:100%; display:block; }
.rpt-cover-fg{ position:absolute; inset:0; padding:0.7in 0.62in; display:flex; flex-direction:column; }
.rpt-cover-top{ display:flex; justify-content:space-between; align-items:flex-start; }
.rpt-cv-logo{ height:30px; width:auto; filter:brightness(0) invert(1); }
.rpt-cv-word{ font-family:Georgia,serif; font-weight:700; letter-spacing:.12em; font-size:14pt; color:#fff; }
.rpt-cover-conf{ font-family:'IBM Plex Mono',monospace; font-size:7.5pt; letter-spacing:.16em; color:rgba(255,255,255,.82);
  border:1px solid rgba(255,255,255,.4); padding:4px 9px; border-radius:2px; }
.rpt-cover-block{ margin-top:auto; }
.rpt-cover--right .rpt-cover-block{ text-align:right; }
.rpt-cover-eyebrow{ font-family:'IBM Plex Mono',monospace; font-size:9pt; letter-spacing:.22em; text-transform:uppercase;
  color:rgba(255,255,255,.85); margin-bottom:16px; }
.rpt-cover-title{ font-family:Georgia,'Times New Roman',serif; font-weight:500; font-size:40pt; line-height:1.06;
  letter-spacing:-.01em; margin:0 0 18px; max-width:90%; color:#fff; }
.rpt-cover--right .rpt-cover-title{ margin-left:auto; }
.rpt-cover-sub{ font-size:11pt; color:rgba(255,255,255,.9); letter-spacing:.01em; }

/* ── THESIS (full-bleed tint page) ── the tint is an absolute layer that overflows the bottom
   (same fragmentation guard as the bleed art); content sits above it. ── */
.rpt-thesis{ break-before:page; break-after:page; position:relative;
  width:100%; height:11in; overflow:visible; }
.rpt-thesis-bg{ position:absolute; top:0; left:0; right:0; bottom:-1.6in; z-index:0; }
.rpt-thesis-inner{ position:relative; z-index:1; height:11in; padding:1.15in 0.8in;
  display:flex; flex-direction:column; }
.rpt-thesis-kicker{ font-family:'IBM Plex Mono',monospace; font-size:9pt; letter-spacing:.2em; text-transform:uppercase; margin-bottom:24px; }
.rpt-thesis-lead{ font-family:Georgia,'Times New Roman',serif; font-weight:500; font-size:26pt; line-height:1.28;
  letter-spacing:-.005em; margin:0 0 30px; max-width:92%; }
.rpt-thesis-lead strong{ color:inherit; font-weight:700; }
.rpt-thesis-meta{ font-size:10.5pt; color:var(--ink2); }
.rpt-thesis-by{ margin-top:10px; font-size:10.5pt; color:var(--ink3); }

/* ── CONTENTS ── */
.rpt-toc-ch{ display:flex; gap:20px; margin-bottom:26px; break-inside:avoid; }
.rpt-toc-thumb{ width:200px; height:80px; flex:none; border-radius:5px; overflow:hidden; }
.rpt-toc-thumb .rpt-art{ width:100%; height:100%; display:block; }
.rpt-toc-chbody{ flex:1; }
.rpt-toc-chnum{ font-family:Georgia,serif; font-size:11pt; color:var(--acc); letter-spacing:.08em; }
.rpt-toc-chtitle{ font-family:Georgia,serif; font-size:16pt; color:var(--ink); margin:0 0 8px; border-bottom:1.5px solid var(--ink); padding-bottom:6px; }
.rpt-toc-list{ list-style:none; margin:0; padding:0; }
.rpt-toc-list li{ display:flex; align-items:baseline; gap:12px; padding:5px 0; font-size:11pt; color:var(--ink2); }
.rpt-toc-num{ font-family:'IBM Plex Mono',monospace; font-size:8.5pt; color:var(--acc); width:22px; flex:none; }

/* ── CHAPTER OPENER ── */
.rpt-chapter-fg{ position:absolute; inset:0; padding:0.9in 0.62in; display:flex; flex-direction:column; justify-content:flex-end; }
.rpt-chapter-num{ font-family:Georgia,serif; font-size:64pt; line-height:.9; color:rgba(255,255,255,.28); margin-bottom:6px; }
.rpt-chapter-title{ font-family:Georgia,'Times New Roman',serif; font-weight:500; font-size:38pt; line-height:1.05;
  margin:0 0 12px; color:#fff; max-width:88%; }
.rpt-chapter-kicker{ font-family:'IBM Plex Mono',monospace; font-size:10pt; letter-spacing:.14em; text-transform:uppercase; color:rgba(255,255,255,.85); }

/* ── CONTENT FLOW — dense two-column editorial layout (consulting / bank report) ── */
.rpt-flow{ column-count:2; column-gap:0.34in; }
/* Full-width blocks span both columns. They do NOT globally avoid breaking — long ones
   (timeline, evidence table) flow across pages so content packs tightly with no gaps; the
   SHORT ones (charts, stat bands) keep their own break-inside:avoid on .rpt-figure/.rpt-stats. */
.rpt-span{ column-span:all; margin:3px 0 14px; }
.rpt-sec-head{ column-span:all; break-inside:avoid; break-after:avoid;
  display:flex; align-items:flex-start; gap:13px; border-bottom:1.5px solid var(--ink);
  padding-bottom:7px; margin:22px 0 12px; }
.rpt-flow > .rpt-sec-head:first-child{ margin-top:0; }
.rpt-sec-num{ font-family:Georgia,serif; font-size:14pt; color:var(--acc); line-height:1; padding-top:2px; }
.rpt-sec-titles{ flex:1; }
.rpt-sec-title{ font-family:Georgia,'Times New Roman',serif; font-weight:600; font-size:15.5pt; margin:0; letter-spacing:-.005em; }
.rpt-sec-reason{ color:var(--ink3); font-size:8.5pt; margin-top:3px; }
.rpt-sec-meta{ text-align:right; white-space:nowrap; }
.rpt-sec-prov{ display:block; font-family:'IBM Plex Mono',monospace; font-size:7pt; color:var(--ink3); margin-top:4px; }

.rpt-pill{ display:inline-block; font-family:'IBM Plex Mono',monospace; font-size:7.5pt; letter-spacing:.03em; padding:2px 8px; border-radius:3px; }
.rpt-pill-pct{ opacity:.7; }

/* prose — flows in the two columns; consistent measure + rhythm */
.rpt-prose{ color:var(--ink2); font-size:9.5pt; line-height:1.62; }
.rpt-prose p{ margin:0 0 8px; }
.rpt-prose ul{ margin:5px 0 8px; padding-left:16px; }
.rpt-prose li{ margin-bottom:4px; }
.rpt-blk-title{ font-weight:650; color:var(--ink); margin:10px 0 4px; font-size:10pt; }
.rpt-verdict{ font-family:Georgia,'Times New Roman',serif; font-weight:500; font-size:18pt; line-height:1.34; color:var(--ink); margin:2px 0 12px; max-width:88%; }

/* STAT CALLOUTS (McKinsey big serif numbers) — the grid may split across pages (tiles are
   independent), but each tile stays whole, so a band near a page end fills rather than jumps. */
.rpt-stats{ display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:20px 26px; margin:8px 0 6px; }
.rpt-stat{ break-inside:avoid; }
.rpt-stat{ border-left:2px solid var(--acc); padding-left:14px; }
.rpt-stat-n{ font-family:Georgia,'Times New Roman',serif; font-weight:600; font-size:30pt; line-height:1; letter-spacing:-.01em; }
.rpt-stat-n--text{ font-size:13.5pt; line-height:1.18; letter-spacing:0; }
.rpt-stat-u{ font-size:14pt; margin-left:3px; opacity:.7; }
.rpt-stat-d{ font-family:'IBM Plex Mono',monospace; font-size:10pt; margin-left:8px; }
.rpt-stat-c{ font-size:9pt; color:var(--ink3); margin-top:8px; line-height:1.4; }

/* charts */
.rpt-figure{ margin:14px 0; padding:14px; border:1px solid var(--hair); border-radius:6px; break-inside:avoid; }
.rpt-fig-cap{ text-align:center; font-size:8.5pt; color:var(--ink3); margin-top:10px; }
.rpt-chart-tbl,.rpt-tbl{ width:100%; border-collapse:collapse; font-size:9pt; }
.rpt-chart-tbl th,.rpt-tbl th{ text-align:left; color:var(--ink3); font-weight:600; font-size:8pt; text-transform:uppercase; letter-spacing:.04em; padding:6px 8px; border-bottom:1.5px solid var(--ink); }
.rpt-chart-tbl td,.rpt-tbl td{ padding:6px 8px; border-bottom:1px solid var(--hair); color:var(--ink2); }
.rpt-chart-tbl tr,.rpt-tbl tr{ break-inside:avoid; }   /* a row stays whole; the table body splits across pages */
.rpt-center{ text-align:center; }

/* hypotheses (ruled_out) */
.rpt-ro-item{ border:1px solid var(--hair); border-radius:5px; padding:11px 13px; margin-bottom:9px; break-inside:avoid; }
.rpt-ro-head{ display:flex; justify-content:space-between; align-items:center; gap:12px; }
.rpt-ro-hyp{ font-weight:600; font-size:10.5pt; }
.rpt-ro-why{ color:var(--ink2); font-size:9.5pt; margin-top:6px; line-height:1.5; }

/* caveats */
.rpt-caveat{ border-left:3px solid #d69e2e; background:#fbf6ec; padding:10px 13px; margin-bottom:9px; border-radius:0 4px 4px 0; break-inside:avoid; }
.rpt-caveat-t{ font-weight:650; font-size:9.5pt; margin-bottom:3px; }
.rpt-caveat-b{ color:var(--ink2); font-size:9.5pt; line-height:1.5; }

/* actions */
.rpt-actions{ margin:6px 0; padding-left:22px; }
.rpt-actions li{ margin-bottom:8px; color:var(--ink); font-size:11pt; }

/* SIDEBAR (grey box like McKinsey's "About MGI") — may split across pages if long */
.rpt-sidebar{ background:var(--wash); border-radius:7px; padding:20px 22px; margin:16px 0 26px; }
.rpt-side-h{ font-family:Georgia,serif; font-weight:600; font-size:13pt; margin-bottom:8px; }
.rpt-side-body{ font-size:9.5pt; color:var(--ink2); }

/* coverage */
.rpt-cov-trust{ color:var(--ink2); font-size:10pt; margin-bottom:10px; }
.rpt-cov{ display:flex; flex-wrap:wrap; gap:7px; }
.rpt-cov-chip{ border:1px solid var(--hair); background:#fff; border-radius:3px; padding:3px 9px; font-size:8.5pt; font-family:'IBM Plex Mono',monospace; color:var(--ink2); }
.rpt-cov-chip b{ color:var(--ink); }

/* timeline */
.rpt-tl-row{ display:flex; gap:10px; align-items:flex-start; padding:4px 0; break-inside:avoid; }
.rpt-tl-when{ width:74px; flex:none; font-size:8pt; color:var(--ink3); text-align:right; padding-top:1px; }
.rpt-tl-dot{ width:8px; height:8px; border-radius:50%; background:var(--acc); margin-top:5px; flex:none; }
.rpt-tl-body{ display:flex; flex-direction:column; }
.rpt-tl-label{ font-size:10pt; color:var(--ink); }
.rpt-tl-src{ font-size:8pt; color:var(--ink3); }

/* causal */
.rpt-causal{ display:flex; flex-direction:column; gap:8px; }
.rpt-lane{ display:flex; gap:12px; align-items:baseline; }
.rpt-lane-name{ font-size:8.5pt; color:var(--ink3); text-transform:uppercase; letter-spacing:.04em; width:120px; flex:none; }
.rpt-lane-chain{ font-size:9.5pt; color:var(--ink2); }
.rpt-arrow{ color:var(--acc); }

/* disclosure — flows after the last content (fills that page's remainder) rather than a new page */
.rpt-disclosure{ page:content; break-inside:avoid; margin-top:26px; padding-top:20px; }
.rpt-disc-rule{ height:3px; width:56px; margin-bottom:16px; }
.rpt-disc-body{ font-size:9pt; color:var(--ink3); line-height:1.6; max-width:90%; }
"""
