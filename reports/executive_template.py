"""A purpose-built, print-safe executive template for initiative reports.

The platform's Investigation view is intentionally interactive and exhaustive.  A
downloaded report has a different job: make the evidence, decision and limitations
clear in a finite, professional document.  This module projects the frozen
ReportSpec into that brief without reusing the investigation UI's raw graph or
accordion structure.
"""

from __future__ import annotations

import html
import math
import re

from . import artwork
from . import charts_svg


def _esc(value):
    return html.escape(str(value if value is not None else ""))


def _plain(value):
    text = str(value or "")
    text = re.sub(r"\*\*(.*?)\*\*", r"\1", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def _clip(value, limit=280):
    text = _plain(value)
    if len(text) <= limit:
        return text
    cut = text[:limit]
    stop = max(cut.rfind(". "), cut.rfind(" "))
    return (cut[:stop] if stop > limit * 0.58 else cut).strip() + "…"


def _num(value, default=0.0):
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else default
    try:
        parsed = float(str(value).replace(",", "").replace("%", "").replace("$", "").strip())
        return parsed if math.isfinite(parsed) else default
    except (TypeError, ValueError):
        return default


def _fmt(value):
    if isinstance(value, str) and not re.fullmatch(r"[\s$,%\d.\-]+", value or ""):
        return _plain(value) or "—"
    number = _num(value, None)
    if number is None:
        return _plain(value) or "—"
    return f"{int(round(number)):,}" if abs(number - round(number)) < 1e-9 else f"{number:,.2f}"


def _blocks(sections, section_id=None):
    result = []
    for section in sections:
        if not isinstance(section, dict) or (section_id and section.get("id") != section_id):
            continue
        for block in section.get("blocks") or []:
            if isinstance(block, dict):
                result.append({**block, "_section_title": section.get("title") or ""})
    return result


def _chart_points(block):
    chart = block.get("chart") if isinstance(block, dict) else {}
    chart = chart if isinstance(chart, dict) else {}
    data = chart.get("data") if isinstance(chart.get("data"), dict) else {}
    rows = data.get("series") or data.get("rows") or []
    rows = [row for row in rows if isinstance(row, dict)]
    sample = rows[0] if rows else {}
    encoding = chart.get("encoding") if isinstance(chart.get("encoding"), dict) else {}
    keys = list(sample.keys())
    x_key = encoding.get("x") or ("category" if "category" in sample else ("time" if "time" in sample else (keys[0] if keys else None)))
    y_key = encoding.get("y") or ("value" if "value" in sample else ("count" if "count" in sample else next((key for key in keys if key != x_key), None)))
    if not x_key or not y_key:
        return [], chart.get("type") or "bar"
    points = []
    for row in rows[:12]:
        raw = row.get(y_key)
        if raw is None:
            continue
        value = _num(raw, None)
        if value is None:
            continue
        points.append({"label": _plain(row.get(x_key)) or "Unlabelled", "value": value})
    return points, chart.get("type") or "bar"


def _bar_chart(points):
    if not points:
        return ""
    maximum = max(max(abs(point["value"]) for point in points), 1)
    rows = []
    for point in points[:7]:
        width = max(3, min(100, abs(point["value"]) / maximum * 100))
        rows.append(
            '<div class="ex-bar-row"><span title="{label}">{label}</span><i><b style="width:{width:.2f}%"></b></i><strong>{value}</strong></div>'.format(
                label=_esc(_clip(point["label"], 26)), width=width, value=_esc(_fmt(point["value"]))
            )
        )
    return '<div class="ex-bar-chart">{}</div>'.format("".join(rows))


def _trend_chart(points):
    if len(points) < 2:
        return _bar_chart(points)
    width, height = 520, 178
    left, right, top, bottom = 10, 12, 16, 34
    values = [point["value"] for point in points]
    low, high = min(values), max(values)
    span = max(high - low, 1)
    coords = []
    for index, point in enumerate(points):
        x = left + (index / (len(points) - 1)) * (width - left - right)
        y = top + (1 - (point["value"] - low) / span) * (height - top - bottom)
        coords.append((x, y))
    polyline = " ".join(f"{x:.1f},{y:.1f}" for x, y in coords)
    area = f"{coords[0][0]:.1f},{height - bottom:.1f} {polyline} {coords[-1][0]:.1f},{height - bottom:.1f}"
    grids = "".join(
        f'<line x1="{left}" y1="{top + row * (height - top - bottom) / 2:.1f}" x2="{width - right}" y2="{top + row * (height - top - bottom) / 2:.1f}"/>'
        for row in range(3)
    )
    dots = "".join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3.3"/>' for x, y in coords)
    return (
        f'<svg class="ex-trend" viewBox="0 0 {width} {height}" role="img" aria-label="Trend chart">'
        f'<g class="ex-grid">{grids}</g><polygon class="ex-area" points="{area}"/>'
        f'<polyline class="ex-line" points="{polyline}"/>{dots}'
        f'<text x="{coords[0][0]:.1f}" y="{height - 9}" text-anchor="start">{_esc(_clip(points[0]["label"], 16))}</text>'
        f'<text x="{coords[-1][0]:.1f}" y="{height - 9}" text-anchor="end">{_esc(_clip(points[-1]["label"], 16))}</text>'
        '</svg>'
    )


def _render_chart(block):
    points, kind = _chart_points(block)
    if not points:
        return ""
    title = _plain(block.get("title") or block.get("_section_title") or "Evidence pattern")
    total = _fmt(sum(point["value"] for point in points))
    body = _trend_chart(points) if kind in {"line", "area", "step", "annotated_line"} else _bar_chart(points)
    return (
        '<figure class="ex-chart"><figcaption><span>{}</span><b>{}</b></figcaption>{}</figure>'.format(
            _esc(title), _esc(total), body
        )
    )


def _section_heading(index, eyebrow, title):
    return (
        '<div class="ex-section-heading"><span>{}</span><div><p>{}</p><h2>{}</h2></div></div>'.format(
            _esc(index), _esc(eyebrow), _esc(title)
        )
    )


def _extract(report):
    report = report or {}
    meta = report.get("meta") if isinstance(report.get("meta"), dict) else {}
    spec = report.get("spec") if isinstance(report.get("spec"), dict) else {}
    sections = [section for section in (spec.get("sections") or []) if isinstance(section, dict)]
    every = _blocks(sections)
    summary = next((block.get("text") for block in _blocks(sections, "exec-summary") if block.get("text")), "")
    verdict_block = next((block for block in every if block.get("role") == "verdict" or block.get("headline")), {})
    verdict = _plain(verdict_block.get("headline") or verdict_block.get("title") or verdict_block.get("text") or summary or meta.get("name"))
    kpis = []
    for block in every:
        if block.get("kind") == "kpi_row":
            kpis.extend([item for item in (block.get("kpis") or []) if isinstance(item, dict)])
    charts = [block for block in every if block.get("kind") == "chart" and _chart_points(block)[0]][:3]
    causal = next((block for block in every if block.get("kind") == "causal_chain"), {})
    timeline = next((block.get("events") for block in every if block.get("kind") == "timeline" and block.get("events")), []) or []
    hypotheses = [item for block in _blocks(sections, "hypotheses") for item in (block.get("items") or []) if isinstance(item, dict)][:3]
    solutions = [block for block in _blocks(sections, "solutions") if block.get("kind") == "prose" and block.get("title")][:2]
    caveats = [item for block in every if block.get("kind") == "caveats" for item in (block.get("cards") or block.get("items") or []) if isinstance(item, dict)][:3]
    coverage = spec.get("coverage") if isinstance(spec.get("coverage"), dict) else {}
    sources = coverage.get("contributed") if isinstance(coverage.get("contributed"), list) else []
    source_mix = []
    for block in _blocks(sections, "source-mix"):
        source_mix.extend({"integration": point["label"], "total": point["value"]} for point in _chart_points(block)[0])
    return {
        "meta": meta, "spec": spec, "summary": summary, "verdict": verdict, "kpis": kpis[:4],
        "charts": charts, "causal": causal, "timeline": [event for event in timeline if isinstance(event, dict)][:6],
        "hypotheses": hypotheses, "solutions": solutions, "caveats": caveats,
        "sources": (source_mix or sources)[:8],
    }


def _cover(data, theme, logo_data_uri):
    meta = data["meta"]
    art = artwork.art(theme, "executive-cover", 1600, 1200, motif=theme["cover_motif"], data={"signals": meta.get("signals") or 0})
    date = str(meta.get("regenerated_at") or meta.get("generated_at") or "")[:10]
    logo = f'<img src="{_esc(logo_data_uri)}" class="ex-logo" alt="Vernais"/>' if logo_data_uri else '<span class="ex-wordmark">VERNAIS</span>'
    return (
        '<section class="ex-cover"><div class="ex-cover-art">{}</div><div class="ex-cover-copy">'
        '<header>{}<span>RESEARCH BRIEF · INTERNAL</span></header><div class="ex-cover-main">'
        '<p>Initiative investigation <b>·</b> {}</p><h1>{}</h1><div class="ex-cover-meta">'
        '<span>{}</span><span>Version {}</span><span>{} grounded signals</span></div></div></div></section>'
    ).format(art, logo, _esc(meta.get("human_id") or "REPORT"), _esc(meta.get("name") or "Untitled investigation"), _esc(date), _esc(meta.get("version") or 1), _esc(meta.get("signals") or 0))


def _metrics(data):
    items = data["kpis"]
    if not items:
        meta, sources = data["meta"], data["sources"]
        items = [
            {"label": "Grounded signals", "value": meta.get("signals") or 0, "unit": "Evidence reviewed"},
            ({"label": "Confidence", "value": f'{meta.get("confidence_pct")}%',
              "unit": _plain(meta.get("confidence")) + " confidence"}
             if meta.get("confidence") and meta.get("confidence_pct") is not None else
             {"label": "Confidence", "value": "\u2014", "unit": "not yet assessed"}),
            {"label": "Sources", "value": len(sources), "unit": "Contributed tools"},
            {"label": "Impact", "value": _plain(meta.get("impact") or "medium").title(), "unit": "Current assessment"},
        ]
    cards = []
    for item in items[:4]:
        intent = _plain(item.get("intent"))
        tone = " ex-risk" if intent == "bad" else (" ex-good" if intent == "good" else "")
        note = _plain(item.get("unit") or item.get("delta") or "Evidence snapshot")
        cards.append('<article class="ex-metric{}"><span>{}</span><strong>{}</strong><small>{}</small></article>'.format(tone, _esc(item.get("label") or "Metric"), _esc(_fmt(item.get("value"))), _esc(note)))
    return '<section class="ex-metrics">{}</section>'.format("".join(cards))


def _causal(data):
    raw = data["causal"]
    steps = []
    for lane in raw.get("lanes") or []:
        if not isinstance(lane, dict):
            continue
        for node in lane.get("nodes") or lane.get("steps") or []:
            label = node.get("label") if isinstance(node, dict) else node
            if _plain(label):
                steps.append((_plain(lane.get("label") or lane.get("name") or "Evidence"), _clip(label, 142)))
    if not steps:
        for node in raw.get("nodes") or []:
            if isinstance(node, dict) and _plain(node.get("label")):
                steps.append((_plain(node.get("type") or node.get("role") or "Evidence"), _clip(node.get("label"), 142)))
    if not steps and data["verdict"]:
        steps = [("Finding", _clip(data["verdict"], 170))]
    unique = []
    for lane, label in steps:
        if label and not any(existing[1] == label for existing in unique):
            unique.append((lane, label))
    if not unique:
        return ""
    cards = "".join('<article><em>{:02d}</em><span>{}</span><p>{}</p></article>'.format(index, _esc(lane), _esc(label)) for index, (lane, label) in enumerate(unique[:4], 1))
    return '<section class="ex-causal">{}<p class="ex-lede">A concise evidence path, designed for decision-making rather than graph navigation.</p><div>{}</div></section>'.format(_section_heading("01", "Decision logic", "The evidence path"), cards)


def _timeline(data):
    events = data["timeline"]
    if not events:
        return ""
    rows = []
    for event in events:
        when = _plain(event.get("date_label") or event.get("when") or event.get("time") or "Undated")[:16]
        label = _clip(event.get("label"), 190)
        source = _plain(event.get("source") or event.get("integration") or "Grounded source")
        ref = _plain(event.get("ref"))
        rows.append('<li><time>{}</time><i></i><div><p>{}</p><span>{}{}</span></div></li>'.format(_esc(when), _esc(label), _esc(source), _esc(f" · {ref}" if ref else "")))
    return '<section class="ex-timeline">{}<ol>{}</ol></section>'.format(_section_heading("02", "Evidence window", "What changed, in order"), "".join(rows))


def _sources(data):
    sources = []
    for source in data["sources"]:
        if not isinstance(source, dict):
            continue
        label = _plain(source.get("integration") or source.get("name"))
        value = _num(source.get("total", source.get("count")), 0)
        if label:
            sources.append((label, value))
    if not sources:
        return ""
    top = max(max(value for _, value in sources), 1)
    rows = "".join('<div><span>{}</span><i><b style="width:{:.2f}%"></b></i><strong>{}</strong></div>'.format(_esc(_clip(label, 25)), max(4, min(100, value / top * 100)), _esc(_fmt(value))) for label, value in sources)
    return '<section class="ex-sources">{}<div>{}</div></section>'.format(_section_heading("03", "Source coverage", "Evidence used in this brief"), rows)


def _decision(data):
    if not data["hypotheses"] and not data["solutions"]:
        return ""
    assessment = []
    for item in data["hypotheses"]:
        assessment.append('<article><span>{}</span><p>{}</p>{}</article>'.format(
            _esc(_plain(item.get("assessment") or "possible").title()), _esc(_clip(item.get("hypothesis"), 190)),
            f'<small>{_esc(_clip(item.get("why"), 180))}</small>' if _plain(item.get("why")) else ""
        ))
    recommendations = []
    for index, item in enumerate(data["solutions"]):
        recommendations.append('<article><span>{}</span><p>{}</p>{}</article>'.format(
            "Priority" if index == 0 else "Alternative", _esc(_clip(item.get("title"), 190)),
            f'<small>{_esc(_clip(item.get("text"), 180))}</small>' if _plain(item.get("text")) else ""
        ))
    cols = []
    if assessment:
        cols.append('<div><h3>Assessment</h3>{}</div>'.format("".join(assessment)))
    if recommendations:
        cols.append('<div><h3>Recommended direction</h3>{}</div>'.format("".join(recommendations)))
    return '<section class="ex-decision">{}<div class="ex-decision-grid">{}</div></section>'.format(_section_heading("04", "Decision record", "What to do next"), "".join(cols))


def _method(data):
    caveats = []
    for item in data["caveats"]:
        text = _clip(item.get("body") or item.get("text") or item.get("title"), 180)
        if text:
            caveats.append(f"<li>{_esc(text)}</li>")
    limitations = '<div><span>Limits to keep in view</span><ul>{}</ul></div>'.format("".join(caveats)) if caveats else ""
    return (
        '<footer class="ex-method"><div><span>Method note</span><p>This brief presents the investigation’s frozen evidence snapshot. '
        'It summarizes grounded records and measured telemetry only; raw graph exploration and source-record inspection remain in Investigation.</p></div>{}</footer>'.format(limitations)
    )


def render_executive_report_html(report, logo_data_uri=None):
    """Render a dedicated PDF brief, using the same ReportSpec but no investigation UI."""
    data = _extract(report)
    meta = data["meta"]
    theme = artwork.choose_theme(artwork.seed_for(meta.get("initiative_id"), meta.get("version")), category=meta.get("category"), data=None)
    palette = theme["pal"]
    charts_svg.set_accent(palette["accent"])
    chart_html = "".join(_render_chart(block) for block in data["charts"])
    confidence = int(round(_num(meta.get("confidence_pct"), 0)))
    summary = _clip(data["summary"], 510)
    thesis = (
        '<section class="ex-thesis"><div><p>Executive assessment</p><h2>{}</h2>{}</div>'
        '<aside><b>{}%</b><span>Evidence confidence</span><small>{} confidence</small></aside></section>'
    ).format(_esc(_clip(data["verdict"], 470)), f'<div class="ex-summary">{_esc(summary)}</div>' if summary and _plain(summary) != data["verdict"] else "", confidence, _esc(_plain(meta.get("confidence") or "not yet assessed").title()))
    chart_section = ('<section class="ex-analytics">{}<div class="ex-charts">{}</div></section>'.format(_section_heading("Data", "Evidence signals", "Measured patterns"), chart_html) if chart_html else "")
    body = "".join([_cover(data, theme, logo_data_uri), '<main>', thesis, _metrics(data), chart_section, _causal(data), '<div class="ex-split">', _timeline(data), _sources(data), '</div>', _decision(data), _method(data), '</main>'])
    css = _CSS.replace("__ACC__", palette["accent"]).replace("__DARK__", palette["bg"][0]).replace("__MID__", palette["bg"][1])
    return f'<!doctype html><html><head><meta charset="utf-8"><style>{css}</style></head><body>{body}</body></html>'


_CSS = r"""
@page{size:8.5in 11in;margin:0.58in 0.62in 0.66in}@page:first{margin:0}
:root{--acc:__ACC__;--dark:__DARK__;--mid:__MID__;--ink:#191714;--muted:#746e66;--line:#ded9d1;--soft:#f6f4f0;--paper:#fff}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}html,body{margin:0;padding:0;background:var(--paper);color:var(--ink);font-family:Arial,'Helvetica Neue',sans-serif;font-size:10pt;line-height:1.5}main{max-width:7.26in;margin:0 auto}.ex-cover{page-break-after:always;position:relative;height:11in;overflow:hidden;color:#fff}.ex-cover-art,.ex-cover-art .rpt-art{position:absolute;inset:0;width:100%;height:100%}.ex-cover-copy{position:relative;height:100%;padding:.72in .66in;display:flex;flex-direction:column}.ex-cover-copy header{display:flex;justify-content:space-between;align-items:flex-start}.ex-logo{max-width:130px;max-height:29px;filter:brightness(0) invert(1)}.ex-wordmark{font-family:Georgia,serif;font-weight:700;font-size:14pt;letter-spacing:.14em}.ex-cover-copy header>span:last-child{border:1px solid rgba(255,255,255,.42);border-radius:999px;padding:5px 9px;font:600 7.5pt 'Courier New',monospace;letter-spacing:.12em;color:rgba(255,255,255,.87)}.ex-cover-main{margin-top:auto;max-width:6.5in}.ex-cover-main>p,.ex-thesis>div>p,.ex-section-heading p{margin:0;font:600 8pt 'Courier New',monospace;letter-spacing:.13em;text-transform:uppercase}.ex-cover-main>p{color:rgba(255,255,255,.81)}.ex-cover-main>p b{color:#ffd26e;margin:0 7px}.ex-cover h1{margin:18px 0 24px;font:500 38pt/1.04 Georgia,'Times New Roman',serif;letter-spacing:-.025em}.ex-cover-meta{display:flex;gap:16px;flex-wrap:wrap;color:rgba(255,255,255,.79);font-size:9.5pt}.ex-cover-meta span+span:before{content:'·';margin-right:16px;color:#ffd26e}
.ex-thesis{display:grid;grid-template-columns:minmax(0,1fr)1.35in;gap:.38in;align-items:end;padding:.06in 0 .38in;border-bottom:1px solid var(--line)}.ex-thesis>div>p,.ex-section-heading p{color:var(--acc)}.ex-thesis h2{margin:10px 0 12px;font:500 24pt/1.23 Georgia,'Times New Roman',serif;letter-spacing:-.02em}.ex-summary{color:var(--muted);font-size:10pt;line-height:1.62}.ex-thesis aside{padding:17px;border:1px solid var(--line);border-radius:8px;background:var(--soft)}.ex-thesis aside b{display:block;margin-bottom:5px;color:var(--acc);font:600 25pt/1 Georgia,serif}.ex-thesis aside span,.ex-thesis aside small{display:block}.ex-thesis aside span{font-weight:600;font-size:8.5pt}.ex-thesis aside small{margin-top:3px;color:var(--muted);font-size:8pt}
.ex-metrics{display:grid;grid-template-columns:repeat(4,1fr);margin-bottom:.34in;border-bottom:1px solid var(--line)}.ex-metric{padding:.2in .14in .21in 0;border-right:1px solid var(--line);display:grid;gap:6px}.ex-metric:not(:first-child){padding-left:.16in}.ex-metric:last-child{border:0}.ex-metric>span,.ex-metric small{color:var(--muted);font-size:8.5pt}.ex-metric strong{font:600 24pt/1 Georgia,serif;letter-spacing:-.02em}.ex-metric.ex-risk strong{color:#bc4337}.ex-metric.ex-good strong{color:#147c50}
.ex-analytics,.ex-causal,.ex-timeline,.ex-sources,.ex-decision{padding:.25in 0 .34in;border-bottom:1px solid var(--line)}.ex-section-heading{display:flex;gap:11px;align-items:flex-start;margin-bottom:.16in;break-after:avoid}.ex-section-heading>span{display:grid;place-items:center;min-width:.34in;height:.21in;padding:0 .05in;border-radius:3px;background:#edf2ff;color:var(--acc);font:700 7.5pt 'Courier New',monospace}.ex-section-heading h2{margin:3px 0 0;font:500 18pt/1.1 Georgia,serif;letter-spacing:-.015em}.ex-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.12in}.ex-chart{margin:0;padding:.14in;border:1px solid var(--line);border-radius:7px;break-inside:avoid}.ex-chart figcaption{display:flex;justify-content:space-between;gap:12px;padding-bottom:.12in;color:var(--muted);font-size:8.5pt}.ex-chart figcaption b{color:var(--ink);font:600 8.5pt 'Courier New',monospace}.ex-bar-chart{display:grid;gap:8px}.ex-bar-row{display:grid;grid-template-columns:1fr 1.25fr auto;gap:7px;align-items:center;font-size:7.5pt}.ex-bar-row>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}.ex-bar-row i,.ex-sources i{display:block;height:5px;border-radius:10px;overflow:hidden;background:var(--line)}.ex-bar-row i b,.ex-sources i b{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--acc),#8fb2ff)}.ex-bar-row strong{font:600 7pt 'Courier New',monospace}.ex-trend{display:block;width:100%;height:auto}.ex-grid line{stroke:var(--line)}.ex-area{fill:var(--acc);fill-opacity:.12}.ex-line{fill:none;stroke:var(--acc);stroke-width:3;stroke-linejoin:round;stroke-linecap:round}.ex-trend circle{fill:#fff;stroke:var(--acc);stroke-width:2.3}.ex-trend text{fill:var(--muted);font:8px 'Courier New',monospace}
.ex-lede{max-width:5.5in;margin:-.03in 0 .17in .45in;color:var(--muted);font-size:9pt}.ex-causal>div:last-child{display:grid;grid-template-columns:repeat(4,1fr);gap:.1in}.ex-causal article{position:relative;min-height:1.3in;padding:.14in;border:1px solid var(--line);border-radius:7px;break-inside:avoid}.ex-causal article:not(:last-child):after{position:absolute;right:-.15in;top:50%;z-index:2;content:'→';display:grid;place-items:center;width:.2in;height:.2in;border:1px solid var(--line);border-radius:50%;background:#fff;color:var(--acc);font-size:8pt}.ex-causal em{display:block;color:var(--acc);font:600 8pt 'Courier New',monospace;font-style:normal}.ex-causal article>span{display:block;margin-top:.14in;color:var(--muted);font-size:7.5pt}.ex-causal article p{margin:.06in 0 0;font:500 10.5pt/1.32 Georgia,serif}
.ex-split{display:grid;grid-template-columns:1.16fr .84fr;gap:.32in}.ex-timeline,.ex-sources{border-bottom:0}.ex-timeline ol{margin:.18in 0 0;padding:0;list-style:none}.ex-timeline li{position:relative;display:grid;grid-template-columns:.68in .14in 1fr;gap:.09in;padding-bottom:.14in;break-inside:avoid}.ex-timeline li:not(:last-child):before{position:absolute;left:.745in;top:.1in;bottom:-.04in;width:1px;background:var(--line);content:''}.ex-timeline time{padding-top:1px;color:var(--muted);text-align:right;font:7pt 'Courier New',monospace}.ex-timeline i{z-index:1;width:.1in;height:.1in;margin-top:2px;border:2px solid var(--acc);border-radius:50%;background:#fff}.ex-timeline p{margin:0;font-size:8.5pt;line-height:1.4}.ex-timeline div span{display:block;margin-top:2px;color:var(--muted);font:6.5pt 'Courier New',monospace}.ex-sources>div{display:grid;gap:.12in;margin-top:.18in}.ex-sources>div>div{display:grid;grid-template-columns:1fr 1.4fr auto;align-items:center;gap:7px;font-size:8pt}.ex-sources strong{color:var(--muted);font:600 7pt 'Courier New',monospace}
.ex-decision-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.12in}.ex-decision-grid>div{padding:.15in;border:1px solid var(--line);border-radius:7px;background:var(--soft)}.ex-decision-grid h3{margin:0 0 .1in;font:600 9pt 'Courier New',monospace}.ex-decision-grid article{padding:.1in 0;border-top:1px solid var(--line);break-inside:avoid}.ex-decision-grid article span{color:var(--acc);font:600 7pt 'Courier New',monospace;text-transform:uppercase;letter-spacing:.07em}.ex-decision-grid article p{margin:.05in 0;font-size:9pt;line-height:1.4}.ex-decision-grid article small{display:block;color:var(--muted);font-size:7.5pt;line-height:1.45}.ex-method{display:grid;grid-template-columns:1fr 1fr;gap:.32in;padding:.27in 0;color:var(--muted);font-size:7.7pt;line-height:1.55}.ex-method span{color:var(--ink);font:600 7.5pt 'Courier New',monospace;letter-spacing:.08em;text-transform:uppercase}.ex-method p,.ex-method ul{margin:.07in 0 0;padding-left:.16in}.ex-method p{padding-left:0}
"""
