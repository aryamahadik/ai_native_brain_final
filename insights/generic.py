"""Bounded, deterministic HTML artifacts for arbitrary record collections.

This is deliberately separate from :mod:`insights.render`, whose excellent review-insight
template assumes star ratings, themes, and quotations.  A CSV export, a product catalogue, or a
JSON API response should not be pushed through that review-shaped renderer (or, worse, be handed
back to a language model and asked to retype an entire HTML document).

``profile`` reads the *complete* parsed attachment and produces a compact, JSON-safe receipt:
record count, observed schema, repeated categorical values, and a bounded sample.  ``build``
turns only that receipt plus optional model-authored copy into a standalone HTML page.  All data
and narrative are escaped at the renderer boundary.  There are no external assets, network calls,
or scripts, so rendering remains fast and predictable even for long source files.
"""
from __future__ import annotations

from collections import Counter
import html
import json
import math
from typing import Any, Iterable

from .analysis import load_records


# Rendering a table with every column or cell does not make an artifact more useful.  It does make
# it slow, visually noisy, and susceptible to one pathological attachment.  These caps are display
# limits only: record and field counts always cover the complete collection.
_MAX_SCHEMA_FIELDS = 24
_MAX_CATEGORY_FIELDS = 14
_MAX_CATEGORY_VALUES = 512
_MAX_CATEGORY_ITEMS = 8
_MAX_SAMPLE_ROWS = 12
_MAX_SAMPLE_COLUMNS = 8
_CELL_CHARS = 220


def _text(value: Any, *, limit: int = _CELL_CHARS) -> str:
    """Return a stable, compact display form without trusting a value's representation."""
    if value is None:
        out = "—"
    elif isinstance(value, bool):
        out = "true" if value else "false"
    elif isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            out = str(value)
        else:
            out = format(value, ".12g")
    elif isinstance(value, (dict, list, tuple)):
        try:
            out = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        except (TypeError, ValueError):
            out = str(value)
    else:
        out = str(value)
    out = " ".join(out.split())
    return out if len(out) <= limit else out[: max(0, limit - 1)].rstrip() + "…"


def _type_name(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "text"
    if isinstance(value, dict):
        return "object"
    if isinstance(value, (list, tuple)):
        return "array"
    return type(value).__name__


def _mapping(record: Any) -> dict[str, Any]:
    """Normalise non-object rows without losing their existence in the record count."""
    if isinstance(record, dict):
        return {str(k): v for k, v in record.items()}
    return {"value": record}


def _coerce_records(raw: Any) -> tuple[list[Any], str]:
    """Use the shared attachment heuristic, with a useful root-object fallback."""
    records, key = load_records(raw)
    if records:
        return list(records), key
    # A valid JSON object containing one observation is still worth rendering.  This does not
    # reinterpret scalar metadata as a CSV-like row collection; it only preserves a root object.
    if isinstance(raw, dict):
        return [raw], "(root object)"
    return [], key


def _field_order(stats: dict[str, dict[str, Any]]) -> list[str]:
    return sorted(stats, key=lambda name: (-int(stats[name]["present"]), name.casefold()))


def _categoricals(records: Iterable[Any], fields: list[str], n_records: int) -> list[dict[str, Any]]:
    """Compute exact repeated scalar values with a hard per-field memory ceiling.

    High-cardinality IDs and free text are *not* charted.  We intentionally omit a field once it
    exceeds the bounded distinct-value budget rather than report an approximate or misleading top
    category list.  For selected fields that remain under the cap, counts are exact over all rows.
    """
    counters = {name: Counter() for name in fields}
    nonempty = Counter()
    overflow: set[str] = set()

    for record in records:
        row = _mapping(record)
        for name in fields:
            if name in overflow or name not in row:
                continue
            value = row[name]
            # Repeated objects/arrays usually describe payloads rather than useful categories.
            if value is None or isinstance(value, (dict, list, tuple)):
                continue
            label = _text(value, limit=120)
            if not label or label == "—":
                continue
            nonempty[name] += 1
            bucket = counters[name]
            if label not in bucket and len(bucket) >= _MAX_CATEGORY_VALUES:
                overflow.add(name)
                counters.pop(name, None)
                continue
            bucket[label] += 1

    out: list[dict[str, Any]] = []
    for name, bucket in counters.items():
        if name in overflow or not bucket:
            continue
        unique = len(bucket)
        top = bucket.most_common(_MAX_CATEGORY_ITEMS)
        max_count = top[0][1]
        # A unique value per row is an identifier or prose, not a categorical breakdown.  Require
        # at least one repeated value and a modest cardinality relative to the full collection.
        if max_count < 2 or unique > max(24, min(_MAX_CATEGORY_VALUES, max(12, n_records // 2 + 1))):
            continue
        out.append({
            "field": name,
            "coverage": nonempty.get(name, 0),
            "unique": unique,
            "values": [{"label": label, "count": count} for label, count in top],
        })

    # Repetition carries more signal than bare coverage.  A deterministic tie-breaker keeps a
    # regenerated artifact stable.
    return sorted(
        out,
        key=lambda item: (-item["values"][0]["count"], -item["coverage"], item["field"].casefold()),
    )[:6]


def profile(raw: object) -> dict:
    """Build a compact, full-file receipt for an arbitrary structured record collection.

    ``raw`` is the parsed JSON/CSV value supplied by the attachment API.  This function never
    truncates the collection before counting it.  It does bound only rendered schema/category/sample
    detail, and states those display limits in the result so downstream clients cannot mistake a
    sample for the dataset.
    """
    records, record_key = _coerce_records(raw)
    n_records = len(records)
    field_stats: dict[str, dict[str, Any]] = {}
    object_rows = 0

    for record in records:
        if isinstance(record, dict):
            object_rows += 1
        for name, value in _mapping(record).items():
            stat = field_stats.setdefault(name, {"present": 0, "types": Counter()})
            stat["present"] += 1
            stat["types"][_type_name(value)] += 1

    ordered = _field_order(field_stats)
    display_fields = ordered[:_MAX_SCHEMA_FIELDS]
    category_fields = display_fields[:_MAX_CATEGORY_FIELDS]
    categories = _categoricals(records, category_fields, n_records) if records else []
    sample_columns = display_fields[:_MAX_SAMPLE_COLUMNS]
    sample_rows = [
        {name: _text(_mapping(record).get(name)) if name in _mapping(record) else "—"
         for name in sample_columns}
        for record in records[:_MAX_SAMPLE_ROWS]
    ]

    schema = []
    for name in display_fields:
        stat = field_stats[name]
        type_summary = ", ".join(
            f"{kind} ({count})" for kind, count in
            sorted(stat["types"].items(), key=lambda pair: (-pair[1], pair[0]))
        )
        schema.append({
            "name": name,
            "present": stat["present"],
            "coverage_pct": round(100 * stat["present"] / n_records) if n_records else 0,
            "types": type_summary,
        })

    notes: list[str] = []
    if n_records == 0:
        notes.append("No records were found in this attachment.")
    elif object_rows != n_records:
        notes.append(f"{n_records - object_rows} row(s) are scalar values and are shown under `value`.")
    if len(ordered) > len(display_fields):
        notes.append(f"Schema display is limited to the {len(display_fields)} most-populated of {len(ordered)} fields.")
    if len(records) > _MAX_SAMPLE_ROWS:
        notes.append(f"The table shows the first {_MAX_SAMPLE_ROWS} rows; all {n_records:,} rows informed the counts.")

    return {
        "kind": "dataset",
        "record_key": record_key,
        "n_records": n_records,
        "n_fields": len(ordered),
        "n_object_rows": object_rows,
        "schema": schema,
        "schema_total": len(ordered),
        "categories": categories,
        "sample_columns": sample_columns,
        "sample_rows": sample_rows,
        "sample_size": len(sample_rows),
        "notes": notes,
        "display_limits": {
            "schema_fields": _MAX_SCHEMA_FIELDS,
            "sample_rows": _MAX_SAMPLE_ROWS,
            "sample_columns": _MAX_SAMPLE_COLUMNS,
        },
    }


def _esc(value: Any) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def _as_list(value: Any) -> list[Any]:
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value] if value not in (None, "") else []


def _integer(value: Any, default: int = 0) -> int:
    """A renderer must not fail merely because an older receipt serialized a number oddly."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _narrative(narrative: dict | None, finding: dict) -> tuple[str, str, str, list[str]]:
    narrative = narrative if isinstance(narrative, dict) else {}
    title = narrative.get("title") or finding.get("title") or "Data overview"
    subtitle = narrative.get("subtitle") or (
        f"{int(finding.get('n_records') or 0):,} records from {finding.get('record_key') or 'the attachment'}"
    )
    summary = narrative.get("summary") or narrative.get("overview") or narrative.get("body") or ""
    takeaways = narrative.get("takeaways") or narrative.get("highlights") or []
    if isinstance(takeaways, dict):
        takeaways = [f"{key}: {value}" for key, value in takeaways.items()]
    return str(title), str(subtitle), str(summary), [str(item) for item in _as_list(takeaways)[:5]]


def _schema_html(schema: Any) -> str:
    if not isinstance(schema, list) or not schema:
        return '<p class="empty">No object fields were detected.</p>'
    rows = []
    for item in schema:
        if not isinstance(item, dict):
            continue
        rows.append(
            "<tr>"
            f"<td><code>{_esc(item.get('name'))}</code></td>"
            f"<td class=\"num\">{_esc(item.get('present'))}</td>"
            f"<td class=\"num\">{_esc(item.get('coverage_pct'))}%</td>"
            f"<td>{_esc(item.get('types'))}</td>"
            "</tr>"
        )
    return (
        '<div class="table-wrap"><table><thead><tr><th>Field</th><th>Present</th>'
        '<th>Coverage</th><th>Observed type</th></tr></thead><tbody>'
        + "".join(rows) + "</tbody></table></div>"
    )


def _categories_html(categories: Any) -> str:
    if not isinstance(categories, list) or not categories:
        return '<p class="empty">No bounded repeated categories were detected. High-cardinality IDs and free text are intentionally omitted.</p>'
    cards = []
    for category in categories:
        if not isinstance(category, dict):
            continue
        values = category.get("values") if isinstance(category.get("values"), list) else []
        max_count = max((_integer(v.get("count")) for v in values if isinstance(v, dict)), default=1)
        bars = []
        for value in values:
            if not isinstance(value, dict):
                continue
            count = max(0, _integer(value.get("count")))
            width = min(100, round(100 * count / max_count)) if max_count else 0
            bars.append(
                '<div class="bar-row"><div class="bar-label" title="' + _esc(value.get("label")) + '">'
                + _esc(value.get("label")) + '</div><div class="bar-track"><div class="bar" style="width:'
                + str(width) + '%"></div></div><b>' + _esc(count) + "</b></div>"
            )
        cards.append(
            '<article class="category"><div class="category-head"><h3><code>' + _esc(category.get("field"))
            + "</code></h3><span>" + _esc(category.get("unique")) + " values</span></div>"
            + "".join(bars) + "</article>"
        )
    return "".join(cards)


def _sample_html(columns: Any, rows: Any) -> str:
    if not isinstance(columns, list) or not columns:
        return '<p class="empty">There are no sample cells to display.</p>'
    headers = "".join(f"<th>{_esc(column)}</th>" for column in columns)
    body = []
    for row in rows if isinstance(rows, list) else []:
        values = row if isinstance(row, dict) else {}
        body.append("<tr>" + "".join(f"<td>{_esc(values.get(str(column), '—'))}</td>" for column in columns) + "</tr>")
    return '<div class="table-wrap sample"><table><thead><tr>' + headers + "</tr></thead><tbody>" + "".join(body) + "</tbody></table></div>"


def build(profile: dict, narrative: dict | None = None) -> str:
    """Render one polished, static, self-contained HTML data artifact.

    The renderer treats both the deterministic profile and optional narrative as untrusted text.
    It intentionally accepts a partial profile so a failed or older analysis response still creates
    an honest, inspectable page instead of crashing a chat turn.
    """
    finding = profile if isinstance(profile, dict) else {}
    title, subtitle, summary, takeaways = _narrative(narrative, finding)
    n_records = _integer(finding.get("n_records"))
    n_fields = _integer(finding.get("n_fields"))
    sample_size = _integer(finding.get("sample_size"))
    record_key = finding.get("record_key") or "the attachment"
    notes = _as_list(finding.get("notes"))

    narrative_html = ""
    if summary or takeaways:
        narrative_html = '<section class="narrative panel">'
        if summary:
            narrative_html += "<p>" + _esc(summary) + "</p>"
        if takeaways:
            narrative_html += "<ul>" + "".join("<li>" + _esc(item) + "</li>" for item in takeaways) + "</ul>"
        narrative_html += "</section>"

    notes_html = "".join("<li>" + _esc(note) + "</li>" for note in notes)
    document = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_esc(title)}</title>
<style>
  :root {{ color-scheme: light dark; --ink:#172033; --muted:#5f6b82; --line:#dbe2ef; --canvas:#f4f7fb; --card:#fff; --accent:#405cf5; --accent-soft:#e9edff; --green:#048968; --shadow:0 18px 55px rgba(24,41,74,.10); }}
  @media (prefers-color-scheme: dark) {{ :root {{ --ink:#ecf0fa; --muted:#aeb9cb; --line:#2a3853; --canvas:#101827; --card:#172237; --accent:#91a4ff; --accent-soft:#263568; --green:#5ed8b4; --shadow:none; }} }}
  * {{ box-sizing:border-box; }} body {{ margin:0; background:var(--canvas); color:var(--ink); font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; -webkit-font-smoothing:antialiased; }}
  main {{ width:min(1180px,calc(100% - 32px)); margin:0 auto; padding:42px 0 70px; }}
  .eyebrow {{ display:inline-flex; align-items:center; gap:8px; font-size:11px; letter-spacing:.13em; font-weight:750; text-transform:uppercase; color:var(--accent); }}
  .eyebrow::before {{ content:""; width:8px; height:8px; border-radius:50%; background:var(--green); box-shadow:0 0 0 4px color-mix(in srgb,var(--green) 16%,transparent); }}
  h1 {{ max-width:900px; margin:13px 0 9px; font-size:clamp(32px,5vw,60px); line-height:1.02; letter-spacing:-.052em; }}
  .subtitle {{ max-width:780px; margin:0; color:var(--muted); font-size:16px; line-height:1.55; }}
  .metrics {{ display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:29px 0; }}
  .metric,.panel,.category {{ background:var(--card); border:1px solid var(--line); border-radius:18px; box-shadow:var(--shadow); }}
  .metric {{ padding:17px 18px; min-height:114px; display:flex; flex-direction:column; justify-content:space-between; }}
  .metric .value {{ font-size:28px; font-weight:760; letter-spacing:-.045em; font-variant-numeric:tabular-nums; }}
  .metric .label {{ color:var(--muted); font-size:12px; font-weight:650; }}
  .narrative {{ padding:20px 22px; margin:0 0 26px; border-left:4px solid var(--accent); }}
  .narrative p {{ margin:0; line-height:1.65; font-size:15px; }} .narrative ul {{ margin:14px 0 0; padding-left:20px; color:var(--muted); line-height:1.65; }}
  .layout {{ display:grid; grid-template-columns:minmax(0,1.08fr) minmax(290px,.92fr); gap:18px; align-items:start; }}
  .panel {{ padding:21px; }} h2 {{ margin:0 0 6px; font-size:17px; letter-spacing:-.02em; }} .help {{ margin:0 0 18px; color:var(--muted); font-size:12.5px; line-height:1.5; }}
  .table-wrap {{ overflow:auto; border:1px solid var(--line); border-radius:12px; }} table {{ border-collapse:collapse; min-width:600px; width:100%; font-size:12.5px; }} th {{ color:var(--muted); background:color-mix(in srgb,var(--canvas) 75%,var(--card)); font-size:10.5px; letter-spacing:.075em; text-transform:uppercase; white-space:nowrap; }} th,td {{ padding:11px 12px; text-align:left; border-bottom:1px solid var(--line); vertical-align:top; }} tbody tr:last-child td {{ border-bottom:0; }} td {{ max-width:265px; overflow-wrap:anywhere; line-height:1.45; }} .num {{ text-align:right; font-variant-numeric:tabular-nums; }} code {{ font-family:"SFMono-Regular",Consolas,"Liberation Mono",monospace; font-size:.92em; color:var(--accent); }}
  .categories {{ display:grid; gap:11px; }} .category {{ padding:15px; box-shadow:none; }} .category-head {{ display:flex; align-items:baseline; justify-content:space-between; gap:10px; margin-bottom:13px; }} .category h3 {{ margin:0; font-size:14px; }} .category-head span {{ color:var(--muted); font-size:11px; white-space:nowrap; }}
  .bar-row {{ display:grid; grid-template-columns:minmax(76px,1.05fr) minmax(65px,1fr) 28px; align-items:center; gap:9px; margin:8px 0; font-size:11.5px; }} .bar-label {{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); }} .bar-track {{ height:8px; overflow:hidden; border-radius:99px; background:var(--accent-soft); }} .bar {{ height:100%; min-width:2px; border-radius:inherit; background:linear-gradient(90deg,var(--accent),var(--green)); }} .bar-row b {{ text-align:right; font-variant-numeric:tabular-nums; font-size:11px; }}
  .sample-panel {{ margin-top:18px; }} .sample td {{ min-width:145px; max-width:310px; }} .empty {{ margin:0; color:var(--muted); line-height:1.55; font-size:13px; }} footer {{ display:flex; gap:18px; justify-content:space-between; align-items:flex-start; margin-top:22px; padding:0 3px; color:var(--muted); font-size:11.5px; line-height:1.5; }} footer ul {{ margin:0; padding-left:18px; }}
  @media (max-width:800px) {{ main {{ width:min(100% - 24px,1180px); padding-top:28px; }} .metrics {{ grid-template-columns:repeat(2,minmax(0,1fr)); }} .layout {{ grid-template-columns:1fr; }} }}
  @media (max-width:440px) {{ .metrics {{ gap:8px; }} .metric {{ padding:14px; min-height:92px; }} .metric .value {{ font-size:23px; }} .panel {{ padding:16px; }} h1 {{ font-size:36px; }} }}
  @media print {{ body {{ background:#fff; }} main {{ width:100%; padding:0; }} .metric,.panel,.category {{ box-shadow:none; }} }}
</style>
</head>
<body>
<main>
  <header>
    <div class="eyebrow">Attachment profile</div>
    <h1>{_esc(title)}</h1>
    <p class="subtitle">{_esc(subtitle)}</p>
  </header>
  <section class="metrics" aria-label="Dataset summary">
    <article class="metric"><div class="value">{n_records:,}</div><div class="label">records measured</div></article>
    <article class="metric"><div class="value">{n_fields:,}</div><div class="label">fields observed</div></article>
    <article class="metric"><div class="value">{sample_size:,}</div><div class="label">sample rows shown</div></article>
    <article class="metric"><div class="value">{_esc(record_key)}</div><div class="label">record collection</div></article>
  </section>
  {narrative_html}
  <section class="layout">
    <article class="panel"><h2>Observed schema</h2><p class="help">Field coverage is calculated across every measured record.</p>{_schema_html(finding.get('schema'))}</article>
    <article class="panel"><h2>Repeated values</h2><p class="help">Only bounded, repeated scalar categories are shown; identifiers and long free text stay out of the chart.</p><div class="categories">{_categories_html(finding.get('categories'))}</div></article>
  </section>
  <section class="panel sample-panel"><h2>Representative rows</h2><p class="help">This is a readable preview, not the counting population.</p>{_sample_html(finding.get('sample_columns'), finding.get('sample_rows'))}</section>
  <footer><span>Generated from the full attachment without model-written HTML.</span>{'<ul>' + notes_html + '</ul>' if notes_html else ''}</footer>
</main>
</body>
</html>"""
    return document
