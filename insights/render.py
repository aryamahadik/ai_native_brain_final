"""STAGE 6 — RENDER. findings (numbers) + narrative (argument) -> one self-contained HTML file.

    findings   machine-computed by analysis.measure(), regenerable, NEVER hand-edited
    narrative  the model's judgement — headline, tiles, chosen quotes, recommendations, caveats
    TEMPLATE   design, validated palette, chart mechanics — lives here, not in the model's output

THE POINT OF THE SPLIT: every number in the finished page is injected from `findings` as one
`const D = {...}`. The model cannot hand-type a statistic into the markup, so the report cannot
silently drift from the data, and re-running the pipeline over a fresh scrape updates the charts
without touching a word of the argument.

Charts are PLAIN DIVS — no charting library, no CDN, no build step, no network:
  · stacked bar    → CSS flex, `flex:<count>` makes segments proportional
  · horizontal bar → `width: value/max*100%`
  · tooltips       → pure CSS `.seg:hover .tip{opacity:1}`, zero JS listeners
  · dark mode      → a second set of hexes stepped for a dark surface, not an inverted filter

⚠️ THE DATA TABLE AND THE IN-MARK LABELS ARE AN ACCESSIBILITY MITIGATION, NOT DECORATION. The
palette is a diverging blue↔red ramp because a star rating is a POLARITY measure; it validates at
CVD ΔE 16.8 (floor 8), but three steps sit under 3:1 contrast. That triggers the relief rule, which
is why values are printed inside the marks and the full table ships at the bottom. Do not remove
either one to "clean up" the page.
"""
from __future__ import annotations

import html as _html
import json
from typing import Any

_STATUS = {"critical": "var(--critical)", "serious": "var(--serious)",
           "good": "var(--good)", "warning": "var(--warning)"}
_TAGS = {"critical": "t-crit", "serious": "t-ser", "warning": "t-warn"}


def _esc(s: Any) -> str:
    """Escape for TEXT position. Narrative prose is model-authored, so it is escaped on the way in
    wherever it is not explicitly an html field (see `_rich`)."""
    return _html.escape(str(s if s is not None else ""), quote=False)


def _rich(s: Any) -> str:
    """Fields the schema documents as HTML (tile labels, notes, recommendation bodies, caveats).

    ⚠️ These are rendered UNESCAPED so `<b>` works, so they are the one injection surface in the
    page. Two things make that safe: the content is authored by the model rather than by a third
    party, and the artifact renders in an `allow-scripts`-only, opaque-origin iframe under
    `default-src 'none'` (§0bq) — it cannot reach the parent app, the session cookie or the network.
    `<script>` is still stripped, because a script here would sit ABOVE the error reporter and
    execute before anything could report it failing.
    """
    t = str(s if s is not None else "")
    low = t.lower()
    for tag in ("<script", "</script", "<iframe", "</iframe", "javascript:", " onerror=", " onload="):
        if tag in low:
            return _esc(t)          # anything script-shaped is shown as literal text, never run
    return t


def _stars(n: Any) -> str:
    try:
        v = max(0, min(5, int(round(float(n)))))
    except (TypeError, ValueError):
        return ""
    return "★" * v + "☆" * (5 - v)


def _tiles(ts: list) -> str:
    out = []
    for t in ts or []:
        d = ""
        if t.get("delta"):
            c = _STATUS.get(str(t.get("status", "serious")), "var(--text-secondary)")
            d = (f'<div class="d" style="color:{c}"><span class="dot" style="background:{c}"></span>'
                 f'{_esc(t["delta"])}</div>')
        out.append(f'<div class="card tile"><div class="k">{_esc(t.get("value"))}</div>'
                   f'<div class="l">{_rich(t.get("label"))}</div>{d}</div>')
    return "\n".join(out)


def _quotes(qs: list, good: bool = False) -> str:
    out = []
    for q in qs or []:
        r = q.get("rating", 5)
        col = "var(--good)" if good else (
            "var(--critical)" if (isinstance(r, (int, float)) and r <= 2) else "var(--serious)")
        out.append(
            f'<div class="q{" good" if good else ""}">'
            f'<p>“{_esc(q.get("text"))}”</p>'
            f'<div class="meta"><span class="stars" style="color:{col}">{_stars(r)}</span>'
            f' · {_esc(q.get("meta"))}</div></div>')
    return "\n".join(out)


def _recs(rs: list) -> str:
    out = []
    for r in rs or []:
        tag = ""
        if r.get("tag"):
            tag = (f'<span class="tag {_TAGS.get(str(r.get("severity", "warning")), "t-warn")}">'
                   f'{_esc(r["tag"])}</span>')
        out.append(f'<li><h3>{_esc(r.get("title"))}{tag}</h3>'
                   f'<p>{_rich(r.get("body"))}</p></li>')
    return "\n".join(out)


def build(findings: dict, narrative: dict) -> str:
    """Merge and return one self-contained HTML document."""
    findings = findings or {}
    narrative = narrative or {}
    cohorts = findings.get("cohorts") or {}

    # THE ONLY DATA THE PAGE EVER SEES. Straight from findings — nothing here is re-typed.
    data = {
        "cohorts": [{"name": k, "n": v.get("n", 0), "mean": v.get("mean", 0),
                     "distribution": v.get("distribution", {})} for k, v in cohorts.items()],
        "drivers": [{"k": k, "v": v} for k, v in (findings.get("themes") or {}).items() if v > 0],
        "praise": [{"k": k, "v": v} for k, v in (findings.get("praise") or {}).items() if v > 0],
        "n_detractors": findings.get("n_detractors", 0),
        "n_promoters": findings.get("n_promoters", 0),
    }

    head = ("<th>Rating</th>"
            + "".join(f"<th>{_esc(k)}</th>" for k in cohorts)
            + "".join(f"<th>{_esc(k)} %</th>" for k in cohorts))

    # The pipeline's own quality flags go INTO THE ARTIFACT, not only into the chat. A caveat the
    # reader never sees is not a caveat.
    flags = ""
    auto = list(findings.get("confounds") or []) + list(findings.get("quality_flags") or [])
    if auto:
        flags = ('<p class="note" style="margin-top:14px"><b>Automatic data-quality flags raised by '
                 'the pipeline:</b></p>'
                 + "".join(f'<div class="flag note">{_esc(c)}</div>' for c in auto))

    fields = {
        "TITLE": _esc(narrative.get("title") or "Review insights"),
        "SUBTITLE": _rich(narrative.get("subtitle")),
        "TILES": _tiles(narrative.get("tiles") or []),
        "CHART1_TITLE": _esc((narrative.get("chart1") or {}).get("title") or "Rating distribution"),
        "CHART1_SUB": _rich((narrative.get("chart1") or {}).get("sub")),
        "CHART1_NOTE": _rich((narrative.get("chart1") or {}).get("note")),
        "CHART2_TITLE": _esc((narrative.get("chart2") or {}).get("title") or "What they complained about"),
        "CHART2_SUB": _rich((narrative.get("chart2") or {}).get("sub")),
        "CHART2_NOTE": _rich((narrative.get("chart2") or {}).get("note")),
        "QUOTES_NEG": _quotes(narrative.get("quotes_negative") or []),
        "QUOTES_POS": _quotes(narrative.get("quotes_positive") or [], good=True),
        "RECOMMENDATIONS": _recs(narrative.get("recommendations") or []),
        "TABLE_HEAD": head,
        "CAVEATS": _rich(narrative.get("caveats")),
        "AUTO_FLAGS": flags,
        "FOOTER": _rich(narrative.get("footer")),
        # `</script>` inside the data would close the tag early and dump the rest into the document
        # as markup. Escaping `<` inside a JS string literal is invisible to JSON.parse.
        "DATA_JS": json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"),
    }

    out = TEMPLATE
    for k, v in fields.items():
        out = out.replace("{{" + k + "}}", v)

    # Fail loudly. A shipped `{{PLACEHOLDER}}` is a visible defect in a document the user will
    # forward to someone else.
    left = [m for m in ("{{" + k + "}}" for k in fields) if m in out]
    if left:
        raise ValueError(f"unfilled placeholders: {left}")
    return out


TEMPLATE = """<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{TITLE}}</title>
<style>
  /* Diverging blue<->red: a star rating is a POLARITY measure, so it gets a two-armed ramp with a
     neutral midpoint — not a rainbow and not one hue per rating. CVD dE 16.8 (floor 8). */
  .viz-root{
    color-scheme: light;
    --surface-0:#f4f3f0; --surface-1:#fcfcfb; --border:#dedcd6;
    --text-primary:#0b0b0b; --text-secondary:#52514e; --text-muted:#7a7873;
    --r5:#1c5cab; --r4:#86b6ef; --r3:#f0efec; --r2:#e8a3a2; --r1:#c03532;
    --seq:#2a78d6;
    --good:#0ca30c; --warning:#fab219; --serious:#ec835a; --critical:#d03b3b;
  }
  @media (prefers-color-scheme: dark){
    :root:where(:not([data-theme="light"])) .viz-root{
      color-scheme: dark;
      --surface-0:#111110; --surface-1:#1a1a19; --border:#383835;
      --text-primary:#fff; --text-secondary:#c3c2b7; --text-muted:#8f8e86;
      --r5:#5598e7; --r4:#9ec5f4; --r3:#383835; --r2:#e08483; --r1:#d03b3b;
      --seq:#3987e5;
    }
  }
  :root[data-theme="dark"] .viz-root{
    color-scheme: dark;
    --surface-0:#111110; --surface-1:#1a1a19; --border:#383835;
    --text-primary:#fff; --text-secondary:#c3c2b7; --text-muted:#8f8e86;
    --r5:#5598e7; --r4:#9ec5f4; --r3:#383835; --r2:#e08483; --r1:#d03b3b;
    --seq:#3987e5;
  }
  *{box-sizing:border-box}
  body{margin:0;font-family:ui-sans-serif,-apple-system,"Segoe UI",Inter,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
  .viz-root{background:var(--surface-0);color:var(--text-primary);min-height:100vh;padding:32px 20px 64px}
  .wrap{max-width:1080px;margin:0 auto}
  header.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:8px}
  h1{font-size:26px;line-height:1.2;margin:0 0 6px;letter-spacing:-.01em}
  .sub{color:var(--text-secondary);font-size:14px;margin:0}
  .toggle{border:1px solid var(--border);background:var(--surface-1);color:var(--text-secondary);border-radius:999px;padding:7px 14px;font-size:12.5px;cursor:pointer}
  .toggle:hover{color:var(--text-primary)}
  section{margin-top:28px}
  h2{font-size:12px;text-transform:uppercase;letter-spacing:.09em;color:var(--text-muted);margin:0 0 12px;font-weight:600}
  .card{background:var(--surface-1);border:1px solid var(--border);border-radius:14px;padding:20px}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
  .tile .k{font-size:32px;font-weight:650;letter-spacing:-.02em;line-height:1.1}
  .tile .l{font-size:12.5px;color:var(--text-secondary);margin-top:6px;line-height:1.4}
  .tile .d{font-size:12px;margin-top:8px;display:inline-flex;align-items:center;gap:6px;font-weight:500}
  .dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
  @media(max-width:820px){.grid2{grid-template-columns:1fr}}
  .chart-title{font-size:15px;font-weight:600;margin:0 0 2px}
  .chart-sub{font-size:12.5px;color:var(--text-secondary);margin:0 0 16px;line-height:1.5}
  .legend{display:flex;flex-wrap:wrap;gap:14px;margin-bottom:14px}
  .legend span{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary)}
  .cohort{margin-bottom:20px}
  .cohort-lab{display:flex;justify-content:space-between;font-size:12.5px;color:var(--text-secondary);margin-bottom:7px}
  .cohort-lab b{color:var(--text-primary);font-weight:600}
  .stack{display:flex;height:34px;gap:2px}
  .seg{position:relative;display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:600;cursor:default;transition:filter .12s}
  .seg:first-child{border-radius:4px 0 0 4px}
  .seg:last-child{border-radius:0 4px 4px 0}
  .seg:hover{filter:brightness(1.08)}
  .seg .tip,.bar .tip{position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);background:var(--text-primary);color:var(--surface-1);padding:6px 9px;border-radius:6px;font-size:11.5px;font-weight:500;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .12s;z-index:5}
  .seg:hover .tip,.bar:hover .tip{opacity:1}
  .rows{display:flex;flex-direction:column;gap:11px}
  .row{display:grid;gap:5px}
  .row .rl{font-size:12.5px;color:var(--text-secondary);display:flex;justify-content:space-between;gap:10px}
  .row .rl b{color:var(--text-primary);font-weight:600;font-variant-numeric:tabular-nums}
  .track{height:14px;background:color-mix(in srgb,var(--text-muted) 13%,transparent);border-radius:4px;position:relative}
  .bar{height:14px;border-radius:4px;background:var(--seq);position:relative;transition:filter .12s}
  .bar:hover{filter:brightness(1.1)}
  .quotes{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  @media(max-width:820px){.quotes{grid-template-columns:1fr}}
  .q{background:var(--surface-1);border:1px solid var(--border);border-left:3px solid var(--critical);border-radius:10px;padding:14px 16px}
  .q.good{border-left-color:var(--good)}
  .q p{margin:0 0 8px;font-size:13.5px;line-height:1.55}
  .q .meta{font-size:11.5px;color:var(--text-muted);display:flex;gap:8px;flex-wrap:wrap}
  .stars{letter-spacing:1px}
  ol.fix{list-style:none;counter-reset:f;padding:0;margin:0;display:flex;flex-direction:column;gap:12px}
  ol.fix li{counter-increment:f;background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:16px 18px 16px 54px;position:relative}
  ol.fix li::before{content:counter(f);position:absolute;left:18px;top:16px;width:24px;height:24px;border-radius:7px;background:var(--seq);color:#fff;font-size:12.5px;font-weight:650;display:flex;align-items:center;justify-content:center}
  ol.fix h3{margin:0 0 6px;font-size:14.5px;font-weight:620}
  ol.fix p{margin:0;font-size:13px;line-height:1.6;color:var(--text-secondary)}
  .tag{display:inline-block;font-size:10.5px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;padding:2px 8px;border-radius:999px;margin-left:8px;vertical-align:2px}
  .t-crit{background:color-mix(in srgb,var(--critical) 16%,transparent);color:var(--critical)}
  .t-ser{background:color-mix(in srgb,var(--serious) 22%,transparent);color:var(--serious)}
  .t-warn{background:color-mix(in srgb,var(--warning) 24%,transparent);color:var(--text-secondary)}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);color:var(--text-secondary)}
  th{color:var(--text-muted);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
  td:first-child{color:var(--text-primary)}
  td.n{text-align:right;font-variant-numeric:tabular-nums}
  details{margin-top:14px}
  summary{cursor:pointer;font-size:12.5px;color:var(--text-secondary);padding:4px 0}
  .note{font-size:12.5px;line-height:1.65;color:var(--text-secondary)}
  .note b{color:var(--text-primary)}
  .flag{border-left:3px solid var(--warning);padding-left:12px;margin:10px 0}
  .empty{color:var(--text-muted);font-size:12.5px;padding:6px 0}
  footer{margin-top:34px;font-size:11.5px;color:var(--text-muted);line-height:1.6;border-top:1px solid var(--border);padding-top:14px}
</style>
</head>
<body>
<div class="viz-root"><div class="wrap">

  <header class="head">
    <div><h1>{{TITLE}}</h1><p class="sub">{{SUBTITLE}}</p></div>
    <button class="toggle" onclick="document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark'">Toggle theme</button>
  </header>

  <section><h2>The headline</h2><div class="tiles">{{TILES}}</div></section>

  <section><div class="grid2">
    <div class="card">
      <p class="chart-title">{{CHART1_TITLE}}</p>
      <p class="chart-sub">{{CHART1_SUB}}</p>
      <div class="legend" id="legend"></div>
      <div id="cohorts"></div>
      <p class="note" style="margin:0">{{CHART1_NOTE}}</p>
    </div>
    <div class="card">
      <p class="chart-title">{{CHART2_TITLE}}</p>
      <p class="chart-sub">{{CHART2_SUB}}</p>
      <div class="rows" id="drivers"></div>
      <p class="note" style="margin-top:16px">{{CHART2_NOTE}}</p>
    </div>
  </div></section>

  <section><h2>In their own words &mdash; the complaints</h2>
    <div class="quotes">{{QUOTES_NEG}}</div></section>

  <section><h2>In their own words &mdash; what's working</h2>
    <div class="quotes">{{QUOTES_POS}}</div></section>

  <section><h2>Where to improve &mdash; ranked</h2>
    <ol class="fix">{{RECOMMENDATIONS}}</ol></section>

  <section><h2>Data table</h2>
    <div class="card"><table>
      <thead><tr>{{TABLE_HEAD}}</tr></thead><tbody id="tbl"></tbody></table></div>
    <details><summary>Method &amp; caveats &mdash; read before quoting these numbers</summary>
      <div class="card" style="margin-top:10px">
        <p class="note">{{CAVEATS}}</p>
        {{AUTO_FLAGS}}
      </div>
    </details>
  </section>

  <footer>{{FOOTER}}</footer>

</div></div>
<script>
/* Injected from findings — the single source of truth. Never hand-edit; re-run the pipeline. */
const D = {{DATA_JS}};

/* Each section renders inside its own try/catch: one bad value must not blank the rest of the
   page, which is the failure mode that makes a dashboard look broken when it is merely incomplete. */
function guard(id, fn){ try{ fn(); }catch(e){
  var el=document.getElementById(id);
  if(el) el.innerHTML='<div class="empty">this section could not render: '+String(e && e.message || e)+'</div>';
} }

const RCOL={'5':'var(--r5)','4':'var(--r4)','3':'var(--r3)','2':'var(--r2)','1':'var(--r1)'};

guard('legend', function(){
  document.getElementById('legend').innerHTML=['5','4','3','2','1'].map(function(k){
    return '<span><span class="dot" style="background:'+RCOL[k]+';'+(k==='3'?'outline:1px solid var(--border)':'')+'"></span>'+k+'&#9733;</span>';
  }).join('');
});

guard('cohorts', function(){
  var el=document.getElementById('cohorts');
  if(!D.cohorts.length){ el.innerHTML='<div class="empty">no rated records in this dataset</div>'; return; }
  el.innerHTML=D.cohorts.map(function(c){
    var segs=['5','4','3','2','1'].map(function(k){
      var v=c.distribution[k]||0; if(!v) return '';
      var pct=c.n?v/c.n*100:0, dark=(k==='5'||k==='1');
      return '<div class="seg" style="flex:'+v+';background:'+RCOL[k]+';color:'+(dark?'#fff':'var(--text-primary)')+'">'
        +(pct>7?v:'')+'<span class="tip">'+k+'&#9733; &mdash; '+v+' of '+c.n+' ('+pct.toFixed(0)+'%)</span></div>';
    }).join('');
    return '<div class="cohort"><div class="cohort-lab"><b>'+c.name+'</b><span>n = '+c.n+' &middot; avg '+c.mean+'&#9733;</span></div><div class="stack">'+segs+'</div></div>';
  }).join('');
});

guard('drivers', function(){
  var el=document.getElementById('drivers');
  if(!D.drivers.length){ el.innerHTML='<div class="empty">no themes matched &mdash; see the caveats</div>'; return; }
  var max=Math.max.apply(null,D.drivers.map(function(d){return d.v;}))||1;
  el.innerHTML=D.drivers.map(function(d){
    return '<div class="row"><div class="rl"><span>'+d.k+'</span><b>'+d.v+'</b></div>'
      +'<div class="track"><div class="bar" style="width:'+(d.v/max*100)+'%">'
      +'<span class="tip">'+d.v+' of '+D.n_detractors+' negative reviews</span></div></div></div>';
  }).join('');
});

guard('tbl', function(){
  document.getElementById('tbl').innerHTML=['5','4','3','2','1'].map(function(k){
    return '<tr><td>'+k+'&#9733;</td>'
      +D.cohorts.map(function(c){return '<td class="n">'+(c.distribution[k]||0)+'</td>';}).join('')
      +D.cohorts.map(function(c){return '<td class="n">'+(c.n?((c.distribution[k]||0)/c.n*100).toFixed(0):0)+'%</td>';}).join('')
      +'</tr>';
  }).join('')
  +'<tr><td><b>Total</b></td>'
  +D.cohorts.map(function(c){return '<td class="n"><b>'+c.n+'</b></td>';}).join('')
  +D.cohorts.map(function(c){return '<td class="n">avg '+c.mean+'&#9733;</td>';}).join('')+'</tr>';
});
</script>
</body></html>"""
