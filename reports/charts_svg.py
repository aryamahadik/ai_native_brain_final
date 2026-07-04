"""charts_svg.py — render a ReportSpec chart block to premium inline SVG for the PDF.

The on-screen report renders charts with recharts (client-only React); the PDF is a
server-rendered document, so chart blocks are drawn here as deterministic, crisp inline
SVG (no browser hydration needed). Pure Python, no dependencies.

Handles the common shapes well — vertical/horizontal bars ([category,value], incl.
negative values on a zero baseline), line/area ([time,value]), donut (proportions,
incl. a single 100% slice) — and falls back to a clean data TABLE for the
multi-dimensional shapes (grouped/stacked/funnel/version×outcome). Never raises;
returns '' when there's no data. Non-finite (NaN/Infinity) values are treated as 0 so a
single bad point never crashes or blanks the whole chart.
"""

import html
import math

_ACCENT = "#2251ff"   # themable per report — set_accent() matches the chart to the report palette
INK = "#1a1a1a"
INK2 = "#55524d"
INK3 = "#8a8681"
GRID = "#e7e3dc"


def set_accent(color):
    """Point the PDF charts at the report's palette accent (module-level; the PDF subprocess
    renders one report at a time, so this is safe). charts_svg is only used by the PDF renderer."""
    global _ACCENT
    if isinstance(color, str) and color.strip():
        _ACCENT = color.strip()


def _hex_to_rgb(h):
    h = h.lstrip("#")
    if len(h) != 6:
        return (34, 81, 255)
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _ramp(n):
    """n restrained, monochrome shades of the theme accent (accent → light tint) — the McKinsey
    single-hue chart palette; categories stay distinguishable but on-theme (no clashing rainbow)."""
    r0, g0, b0 = _hex_to_rgb(_ACCENT)
    out = []
    n = max(1, n)
    for k in range(n):
        t = 0.0 if n == 1 else (k / (n - 1)) * 0.6
        r = int(r0 + (255 - r0) * t)
        g = int(g0 + (255 - g0) * t)
        b = int(b0 + (255 - b0) * t)
        out.append(f"#{r:02x}{g:02x}{b:02x}")
    return out


def _esc(v):
    return html.escape(str(v if v is not None else ""))


def _lab(v, n):
    """Truncate the RAW label to n chars, THEN escape (so a cut never lands mid-entity)."""
    s = str(v) if v is not None else ""
    return _esc(s[:n])


def _num(v, d=0.0):
    """Coerce to a FINITE float; non-numeric / NaN / Infinity → default (keeps SVG coords sane)."""
    if isinstance(v, bool):
        return d
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else d
    try:
        f = float(str(v).replace(",", "").replace("$", "").replace("%", "").strip())
        return f if math.isfinite(f) else d
    except (TypeError, ValueError):
        return d


def _fmt(v):
    n = _num(v, None)
    if n is None or not math.isfinite(n):
        return _esc(v) if isinstance(v, str) else "—"
    if abs(n - round(n)) < 1e-9:
        return f"{int(round(n)):,}"
    return f"{n:,.2f}"


def _series(chart):
    data = chart.get("data") or {}
    series = data.get("series")
    if isinstance(series, list) and series:
        return [r for r in series if isinstance(r, dict)]
    rows = data.get("rows")
    if isinstance(rows, list) and rows:
        return [r if isinstance(r, dict) else {"value": r} for r in rows]
    return []


def _keys(chart, series):
    enc = chart.get("encoding") or {}
    x = enc.get("x")
    y = enc.get("y")
    if not series:
        return x, y
    sample = series[0]
    keys = list(sample.keys())
    if not x:
        x = "category" if "category" in keys else ("time" if "time" in keys else ("entity" if "entity" in keys else keys[0] if keys else None))
    if not y:
        y = "value" if "value" in keys else ("count" if "count" in keys else (keys[1] if len(keys) > 1 else keys[0] if keys else None))
    return x, y


def _bar_vertical(series, xk, yk, horizontal=False):
    pts = [(r.get(xk), _num(r.get(yk))) for r in series][:14]   # raw label kept; escaped at render
    if not pts:
        return ""
    vals = [v for _, v in pts]
    if not any(v != 0 for v in vals):   # all-zero → no meaningful bars (fall back to the data table)
        return ""
    if horizontal:
        vmax = max((abs(v) for v in vals), default=0) or 1
        W, rowh, gap, labelw = 520, 26, 8, 130
        H = len(pts) * (rowh + gap) + 12
        barw = W - labelw - 60
        out = [f'<svg viewBox="0 0 {W} {H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Helvetica, Arial, sans-serif">']
        y = 8
        for label, v in pts:
            w = max(2, (abs(v) / vmax) * barw)
            out.append(f'<text x="0" y="{y + rowh * 0.62}" font-size="10.5" fill="{INK2}">{_lab(label, 22)}</text>')
            out.append(f'<rect x="{labelw}" y="{y}" width="{w:.1f}" height="{rowh}" rx="2.5" fill="{_ACCENT}"/>')
            out.append(f'<text x="{labelw + w + 6:.1f}" y="{y + rowh * 0.66}" font-size="10.5" fill="{INK}" font-weight="600">{_fmt(v)}</text>')
            y += rowh + gap
        out.append("</svg>")
        return "".join(out)
    # vertical columns — zero-baseline so negatives render below the axis, positives above.
    W, H, pad_b, pad_t = 560, 240, 46, 16
    n = len(pts)
    slot = W / n
    barw = min(46, slot * 0.6)
    plot_h = H - pad_b - pad_t
    lo = min(min(vals), 0.0)
    hi = max(max(vals), 0.0)
    span = (hi - lo) or 1
    zero_y = (H - pad_b) - ((0 - lo) / span) * plot_h
    colors = _ramp(n)
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Helvetica, Arial, sans-serif">']
    out.append(f'<line x1="0" y1="{zero_y:.1f}" x2="{W}" y2="{zero_y:.1f}" stroke="{GRID}" stroke-width="1"/>')
    for i, (label, v) in enumerate(pts):
        cx = i * slot + slot / 2
        x = cx - barw / 2
        bar_top = (H - pad_b) - ((v - lo) / span) * plot_h
        if v >= 0:
            y, h = bar_top, max(1.0, zero_y - bar_top)
        else:
            y, h = zero_y, max(1.0, bar_top - zero_y)
        color = colors[i % len(colors)]
        out.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{barw:.1f}" height="{h:.1f}" rx="2.5" fill="{color}"/>')
        ly = (y - 5) if v >= 0 else (y + h + 11)
        out.append(f'<text x="{cx:.1f}" y="{ly:.1f}" font-size="10" fill="{INK}" font-weight="600" text-anchor="middle">{_fmt(v)}</text>')
        out.append(f'<text x="{cx:.1f}" y="{H - pad_b + 15:.1f}" font-size="9.5" fill="{INK3}" text-anchor="middle">{_lab(label, 12)}</text>')
    out.append("</svg>")
    return "".join(out)


def _line(series, xk, yk, area=True):
    pts = [(r.get(xk), _num(r.get(yk))) for r in series][:60]
    if len(pts) < 2:
        return ""
    vals = [v for _, v in pts]
    vmax, vmin = max(vals), min(vals)
    span = (vmax - vmin) or 1
    W, H, pad_b, pad_t, pad_l = 560, 220, 40, 18, 8
    plot_w = W - pad_l - 8
    plot_h = H - pad_b - pad_t
    n = len(pts)
    coords = []
    for i, (_, v) in enumerate(pts):
        x = pad_l + (i / (n - 1)) * plot_w
        y = pad_t + (1 - (v - vmin) / span) * plot_h
        coords.append((x, y))
    poly = " ".join(f"{x:.1f},{y:.1f}" for x, y in coords)
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Helvetica, Arial, sans-serif">']
    for gy in (pad_t, pad_t + plot_h / 2, pad_t + plot_h):
        out.append(f'<line x1="{pad_l}" y1="{gy:.1f}" x2="{W - 8}" y2="{gy:.1f}" stroke="{GRID}" stroke-width="1"/>')
    if area:
        base = pad_t + plot_h
        ap = f"{coords[0][0]:.1f},{base:.1f} " + poly + f" {coords[-1][0]:.1f},{base:.1f}"
        out.append(f'<polygon points="{ap}" fill="{_ACCENT}" fill-opacity="0.10"/>')
    out.append(f'<polyline points="{poly}" fill="none" stroke="{_ACCENT}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>')
    for x, y in coords:
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.6" fill="{_ACCENT}"/>')
    out.append(f'<text x="{coords[0][0]:.1f}" y="{H - 6}" font-size="9" fill="{INK3}" text-anchor="start">{_lab(pts[0][0], 16)}</text>')
    out.append(f'<text x="{coords[-1][0]:.1f}" y="{H - 6}" font-size="9" fill="{INK3}" text-anchor="end">{_lab(pts[-1][0], 16)}</text>')
    out.append(f'<text x="{coords[-1][0]:.1f}" y="{coords[-1][1] - 8:.1f}" font-size="10" fill="{INK}" font-weight="600" text-anchor="end">{_fmt(pts[-1][1])}</text>')
    out.append("</svg>")
    return "".join(out)


def _donut(series, xk, yk):
    pts = [(r.get(xk), _num(r.get(yk))) for r in series if _num(r.get(yk)) > 0][:8]
    total = sum(v for _, v in pts)
    if not pts or total <= 0:
        return ""
    cx, cy, r, rin = 90, 90, 78, 46
    colors = _ramp(len(pts))
    out = [f'<svg viewBox="0 0 400 190" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Helvetica, Arial, sans-serif">']
    ang = -math.pi / 2
    for i, (label, v) in enumerate(pts):
        frac = v / total
        color = colors[i % len(colors)]
        # A near-100% slice as a single arc closes an exact 2π loop → a degenerate zero-length
        # path SVG renderers draw as NOTHING. Draw a FULL RING (two 180° arcs, hole via evenodd).
        if frac >= 0.9995:
            out.append(
                f'<path fill-rule="evenodd" fill="{color}" d="'
                f'M {cx - r} {cy} A {r} {r} 0 1 1 {cx + r} {cy} A {r} {r} 0 1 1 {cx - r} {cy} Z '
                f'M {cx - rin} {cy} A {rin} {rin} 0 1 0 {cx + rin} {cy} A {rin} {rin} 0 1 0 {cx - rin} {cy} Z"/>'
            )
            ang = ang + 2 * math.pi
            continue
        a2 = ang + frac * 2 * math.pi
        large = 1 if frac > 0.5 else 0
        x1, y1 = cx + r * math.cos(ang), cy + r * math.sin(ang)
        x2, y2 = cx + r * math.cos(a2), cy + r * math.sin(a2)
        xi1, yi1 = cx + rin * math.cos(a2), cy + rin * math.sin(a2)
        xi2, yi2 = cx + rin * math.cos(ang), cy + rin * math.sin(ang)
        out.append(f'<path d="M {x1:.1f} {y1:.1f} A {r} {r} 0 {large} 1 {x2:.1f} {y2:.1f} L {xi1:.1f} {yi1:.1f} A {rin} {rin} 0 {large} 0 {xi2:.1f} {yi2:.1f} Z" fill="{color}"/>')
        ang = a2
    ly = 26
    for i, (label, v) in enumerate(pts):
        color = colors[i % len(colors)]
        pct = round(v / total * 100)
        out.append(f'<rect x="200" y="{ly - 9}" width="10" height="10" rx="2" fill="{color}"/>')
        out.append(f'<text x="216" y="{ly}" font-size="10.5" fill="{INK2}">{_lab(label, 20)} · {_fmt(v)} ({pct}%)</text>')
        ly += 20
    out.append("</svg>")
    return "".join(out)


def _table(chart, series):
    if not series:
        return ""
    cols = []
    for r in series:
        for k in r.keys():
            if k not in cols:
                cols.append(k)
    cols = cols[:6]
    head = "".join(f'<th>{_esc(c)}</th>' for c in cols)
    body = []
    for r in series[:24]:
        cells = "".join(f'<td>{_fmt(r.get(c)) if isinstance(r.get(c), (int, float)) else _esc(r.get(c))}</td>' for c in cols)
        body.append(f"<tr>{cells}</tr>")
    return f'<table class="rpt-chart-tbl"><thead><tr>{head}</tr></thead><tbody>{"".join(body)}</tbody></table>'


def chart_to_html(chart):
    """chart = block.chart {type, data, encoding, ...}. Returns an HTML fragment ('' if no data)."""
    if not isinstance(chart, dict):
        return ""
    try:
        series = _series(chart)
        if not series:
            return ""
        ctype = (chart.get("type") or "").strip().lower()
        enc = chart.get("encoding") or {}
        xk, yk = _keys(chart, series)
        if not xk or not yk:
            return _table(chart, series)
        two_dim = all(isinstance(r.get(xk), (str, int, float)) and (yk in r) for r in series[:4])
        if ctype in ("bar", "lollipop") and enc.get("orientation") == "horizontal":
            return _bar_vertical(series, xk, yk, horizontal=True) or _table(chart, series)
        if ctype in ("bar", "column", "lollipop") and two_dim:
            return _bar_vertical(series, xk, yk) or _table(chart, series)
        if ctype in ("line", "area", "annotated_line", "step") and two_dim:
            return _line(series, xk, yk, area=(ctype == "area")) or _table(chart, series)
        if ctype == "donut" and two_dim:
            return _donut(series, xk, yk) or _table(chart, series)
        return _table(chart, series)
    except Exception as e:
        print("[reports.charts_svg] render failed:", e)
        return ""
