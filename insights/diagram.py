"""Source-driven architecture-diagram artifacts.

This renderer exists for the class of request that used to be the least reliable in
chat: a person uploads a long technical plan and asks for an architecture block
diagram.  Asking a model to first reproduce that diagram as a multi-thousand-token
HTML/SVG tool argument means no preview can exist until the whole argument closes.

Instead, this module reads the original document server-side, extracts its visible
structure, and emits a bounded self-contained HTML document.  It is intentionally
an *architecture map*, not an AI-authored interpretation: every displayed block is
derived from a heading or list item in the supplied source.  The resulting SVG is
offline, accessible, and safe to render in the sandboxed artifact preview.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from html import escape
from pathlib import PurePath
import re
from typing import Any


MAX_OUTPUT_BYTES = 1_800_000
DEFAULT_MAX_SOURCE_CHARS = 240_000
MAX_NODES = 30
MAX_LABEL_CHARS = 72

_HEADING = re.compile(r"^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$")
_BULLET = re.compile(r"^\s*(?:[-*+] |\d+[.)] )(.+?)\s*$")
_ID = re.compile(r"^(?:§\s*)?(?:[A-Z]\d+(?:\.\d+)?|R\d+(?:\.\d+)?|PHASE\s+\d+|STAGE\s+\d+)\b", re.I)
_STAGE_ID = re.compile(r"\b([AB])\s*([1-9]\d?)(?:\.\d+)?\b", re.I)
_WS = re.compile(r"\s+")


@dataclass(frozen=True)
class DiagramMeta:
    title: str
    source_chars: int
    rendered_source_chars: int
    source_total_chars: int | None
    source_truncated: bool
    nodes: int
    lanes: int
    output_bytes: int


@dataclass(frozen=True)
class _Node:
    label: str
    detail: str
    lane: str


_LANES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Sources & ingestion", ("source", "ingest", "input", "collect", "connect", "sync", "upload", "a9")),
    ("Write path", ("write", "dedup", "embed", "route", "extract", "verify", "resolve", "topic", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8")),
    ("Knowledge graph & trust", ("graph", "kg", "entity", "relation", "receipt", "semiring", "evidence", "store", "arcadedb", "database")),
    ("Read & investigation", ("read", "query", "retriev", "recall", "rank", "jury", "hypoth", "debate", "synth", "nli", "b1", "b2", "b3", "b4", "b5", "b6", "b7")),
    ("Answers & actions", ("answer", "output", "report", "action", "decision", "result", "chat", "visual", "artifact", "renderer", "render")),
)

_LANE_COLORS = {
    "Sources & ingestion": ("#4f8cff", "#1c3d75"),
    "Write path": ("#33d6a6", "#15584c"),
    "Knowledge graph & trust": ("#af86ff", "#513f89"),
    "Read & investigation": ("#ffb566", "#734422"),
    "Answers & actions": ("#ff7eae", "#743450"),
}


def _text(value: Any) -> str:
    return str(value if value is not None else "").replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")


def _clean(value: Any, limit: int = MAX_LABEL_CHARS) -> str:
    text = _text(value)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"[`*_~]", "", text)
    text = re.sub(r"<[^>]*>", "", text)
    text = _WS.sub(" ", text).strip(" -:|#")
    if len(text) > limit:
        return text[: max(1, limit - 1)].rstrip() + "…"
    return text


def _filename_title(filename: str) -> str:
    name = PurePath(str(filename or "")).name
    if "." in name and not name.startswith("."):
        name = name.rsplit(".", 1)[0]
    return _clean(re.sub(r"[_-]+", " ", name), 130)


def extract_title(text: Any, *, filename: str = "", title: str = "") -> str:
    supplied = _clean(title, 160)
    if supplied:
        return supplied
    for line in _text(text).splitlines():
        m = _HEADING.match(line)
        if m and len(m.group(1)) == 1:
            found = _clean(m.group(2), 160)
            if found:
                return found
    return _filename_title(filename) or "Architecture map"


def _lane_for(label: str) -> str:
    low = label.lower()
    # The phase identifiers in technical plans have a useful meaning even when their prose is
    # terse. `3.1 A1` is deliberately recognised too: technical plans commonly put a chapter
    # number before the component identifier.
    stage = _STAGE_ID.search(label)
    if stage and stage.group(1).upper() == "A" and stage.group(2) == "9":
        return "Sources & ingestion"
    if stage and stage.group(1).upper() == "A":
        return "Write path"
    if stage and stage.group(1).upper() == "B":
        return "Read & investigation"
    if re.search(r"\b(?:r\d+|b\d+)\b", low):
        return "Read & investigation"
    for lane, words in _LANES:
        if any(word in low for word in words):
            return lane
    return "Knowledge graph & trust"


def _first_detail(lines: list[str], start: int, stop: int) -> str:
    for line in lines[start:stop]:
        candidate = line.strip()
        if not candidate or _HEADING.match(candidate):
            continue
        bullet = _BULLET.match(candidate)
        if bullet:
            candidate = bullet.group(1)
        candidate = _clean(candidate, 112)
        if candidate:
            return candidate
    return "Source-defined stage"


def _extract_nodes(source: str) -> list[_Node]:
    lines = source.splitlines()
    headings: list[tuple[int, int, str]] = []
    for index, line in enumerate(lines):
        m = _HEADING.match(line)
        if m:
            label = _clean(m.group(2))
            if label:
                headings.append((index, len(m.group(1)), label))

    def make_node(n: int) -> _Node:
        index, level, label = headings[n]
        # The next heading at the same/higher level ends this stage's local synopsis.
        stop = len(lines)
        for later_index, later_level, _later_label in headings[n + 1:]:
            if later_level <= level:
                stop = later_index
                break
        return _Node(label=label, detail=_first_detail(lines, index + 1, stop), lane=_lane_for(label))

    # An architecture plan with explicit A*/B* stages should be diagrammed around those stages,
    # not around the first thirty editorial/review headings. The previous first-N strategy made a
    # real master plan look like its repair ledger and hid its Write/Read architecture entirely.
    stage_indices: list[int] = []
    seen_stage_ids: set[str] = set()
    for n, (_index, _level, label) in enumerate(headings):
        stage = _STAGE_ID.search(label)
        if not stage:
            continue
        # A plan often refers back to a stage later (“Phase 1.5 (A9)”, “D11 + D12 · B1”).
        # The first heading is the component definition; later occurrences are discussion of it,
        # not a second box in the architecture.
        stage_id = f"{stage.group(1).upper()}{stage.group(2)}"
        if stage_id in seen_stage_ids:
            continue
        seen_stage_ids.add(stage_id)
        stage_indices.append(n)
    nodes: list[_Node] = []
    if stage_indices:
        picked: set[int] = set(stage_indices[:MAX_NODES])
        # Add a small number of central and output anchors when the document names them. These are
        # intentionally derived from actual headings; the renderer never invents a component just
        # to make a diagram look balanced.
        support_terms = (
            ("Knowledge graph & trust", ("receipt rule", "semiring", "absorption", "knowledge graph", "constraint"), 2),
            ("Answers & actions", ("renderer", "action and arbitration", "cited answer", "answer"), 2),
        )
        for wanted_lane, terms, max_additions in support_terms:
            added = 0
            for n, (_index, _level, label) in enumerate(headings):
                if n in picked:
                    continue
                low = label.lower()
                # A long technical master plan commonly starts with an editorial pass/repair log.
                # Its headings mention “receipt” and “answer” but are not components; prefer the
                # numbered architecture chapters that follow rather than drawing the review history.
                if re.match(r"^0\.", label) or "pass " in low:
                    continue
                if _lane_for(label) != wanted_lane or not any(term in low for term in terms):
                    continue
                picked.add(n)
                added += 1
                if added >= max_additions or len(picked) >= MAX_NODES:
                    break
        nodes = [make_node(n) for n in sorted(picked)[:MAX_NODES]]
    else:
        for n, (_index, level, label) in enumerate(headings):
            # Deep sub-headings can be low-value prose. Keep phase-labelled headings, and retain
            # ordinary headings until the diagram has enough structure for a meaningful map.
            if level > 3 and not _ID.match(label) and len(nodes) >= 10:
                continue
            nodes.append(make_node(n))
            if len(nodes) >= MAX_NODES:
                break

    # Flat plans often describe the architecture as a numbered/bulleted sequence rather than H2s.
    # Add those stages only when headings did not supply enough source-derived blocks.
    if len(nodes) < 6:
        seen = {node.label.lower() for node in nodes}
        for line in lines:
            m = _BULLET.match(line)
            if not m:
                continue
            label = _clean(m.group(1))
            if len(label) < 4 or label.lower() in seen:
                continue
            if not (_ID.match(label) or len(nodes) < 3):
                continue
            nodes.append(_Node(label=label, detail="Source-defined component", lane=_lane_for(label)))
            seen.add(label.lower())
            if len(nodes) >= MAX_NODES:
                break

    if not nodes:
        chunks = [_clean(part, 72) for part in re.split(r"\n\s*\n", source) if _clean(part, 72)]
        nodes = [
            _Node(label=part, detail="Source-defined component", lane="Knowledge graph & trust")
            for part in chunks[:5]
        ]
    if not nodes:
        nodes = [_Node(label="Source document", detail="No readable sections were found", lane="Knowledge graph & trust")]
    return nodes


def _group(nodes: list[_Node]) -> list[tuple[str, list[_Node]]]:
    grouped: dict[str, list[_Node]] = {lane: [] for lane, _words in _LANES}
    for node in nodes:
        grouped.setdefault(node.lane, []).append(node)
    return [(lane, grouped[lane]) for lane, _words in _LANES if grouped.get(lane)]


def _svg_text(label: str, x: int, y: int, color: str) -> str:
    words = label.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if len(candidate) > 24 and current:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    lines = lines[:2]
    if len(words) and len(lines) == 2 and " ".join(lines).strip() != label.strip():
        lines[-1] = _clean(lines[-1], 22)
    spans = "".join(
        f'<tspan x="{x}" dy="{0 if i == 0 else 16}">{escape(line)}</tspan>'
        for i, line in enumerate(lines)
    )
    return f'<text x="{x}" y="{y}" fill="{color}" font-size="13" font-weight="650">{spans}</text>'


def _diagram_svg(groups: list[tuple[str, list[_Node]]]) -> str:
    width = 1160
    card_w = 236
    card_h = 72
    left = 152
    gap = 18
    max_per_row = 4
    layouts: list[tuple[str, list[_Node], int, int]] = []
    y = 44
    for lane, nodes in groups:
        rows = max(1, (len(nodes) + max_per_row - 1) // max_per_row)
        lane_h = max(104, rows * (card_h + 16) + 42)
        layouts.append((lane, nodes, y, lane_h))
        y += lane_h + 22
    height = y + 28
    parts = [
        f'<svg class="architecture-svg" viewBox="0 0 {width} {height}" role="img" aria-labelledby="diagram-title diagram-desc" xmlns="http://www.w3.org/2000/svg">',
        '<title id="diagram-title">Source-derived architecture block diagram</title>',
        '<desc id="diagram-desc">Architecture stages are grouped in layers and flow downward through the document-defined system.</desc>',
        '<defs><filter id="shadow" x="-20%" y="-30%" width="140%" height="170%"><feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#050b20" flood-opacity=".34"/></filter><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#7f91bb"/></marker></defs>',
    ]
    for lane_index, (lane, nodes, y, lane_h) in enumerate(layouts):
        accent, shade = _LANE_COLORS[lane]
        parts.append(f'<rect x="18" y="{y}" width="1124" height="{lane_h}" rx="20" fill="#0b1734" fill-opacity=".72" stroke="{shade}" stroke-width="1"/>')
        parts.append(f'<rect x="18" y="{y}" width="7" height="{lane_h}" rx="3.5" fill="{accent}"/>')
        parts.append(f'<text x="45" y="{y + 38}" fill="#eaf0ff" font-size="15" font-weight="700">{escape(lane)}</text>')
        parts.append(f'<text x="45" y="{y + 60}" fill="#93a4cb" font-size="11.5">{len(nodes)} source-defined stage{"s" if len(nodes) != 1 else ""}</text>')
        for index, node in enumerate(nodes):
            row, col = divmod(index, max_per_row)
            x = left + col * (card_w + gap)
            cy = y + 17 + row * (card_h + 16)
            parts.append(f'<g filter="url(#shadow)"><rect x="{x}" y="{cy}" width="{card_w}" height="{card_h}" rx="13" fill="#122344" stroke="{accent}" stroke-opacity=".7"/></g>')
            parts.append(f'<circle cx="{x + 18}" cy="{cy + 18}" r="5" fill="{accent}"/>')
            parts.append(_svg_text(node.label, x + 31, cy + 24, "#f4f7ff"))
            detail = _clean(node.detail, 44)
            parts.append(f'<text x="{x + 18}" y="{cy + 59}" fill="#9eafd3" font-size="10.5">{escape(detail)}</text>')
            if col and index > 0:
                parts.append(f'<path d="M {x - gap + 3} {cy + card_h / 2:.0f} H {x - 8}" stroke="#6f82ad" stroke-width="1.4" marker-end="url(#arrow)"/>')
        if lane_index < len(layouts) - 1:
            next_y = layouts[lane_index + 1][2]
            cx = width // 2
            parts.append(f'<path d="M {cx} {y + lane_h + 4} V {next_y - 7}" stroke="#7f91bb" stroke-width="1.6" stroke-dasharray="4 5" marker-end="url(#arrow)"/>')
    parts.append('</svg>')
    return "".join(parts)


def _template(title: str, groups: list[tuple[str, list[_Node]]], svg: str, notice: str) -> str:
    legend = "".join(
        f'<li><span style="background:{_LANE_COLORS[lane][0]}"></span>{escape(lane)}</li>' for lane, _nodes in groups
    )
    outline = "".join(
        f'<section class="outline-lane"><h2><i style="background:{_LANE_COLORS[lane][0]}"></i>{escape(lane)}</h2>'
        + "".join(
            f'<article><h3>{escape(node.label)}</h3><p>{escape(node.detail)}</p></article>' for node in nodes
        )
        + '</section>'
        for lane, nodes in groups
    )
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{escape(title)}</title><style>
:root{{color-scheme:dark;--ink:#f4f7ff;--muted:#9eafd3;--line:#28456f;--surface:#09142d;--panel:#0e1d3d;}}
*{{box-sizing:border-box}} body{{margin:0;min-width:320px;background:radial-gradient(circle at 15% -8%,#294887 0,transparent 34%),radial-gradient(circle at 91% 0,#4d285e 0,transparent 29%),#060d20;color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.5}}
.shell{{max-width:1280px;margin:auto;padding:44px 28px 68px}} .eyebrow{{display:inline-flex;gap:8px;align-items:center;color:#a7b9e6;font-size:11px;font-weight:750;letter-spacing:.14em;text-transform:uppercase}} .eyebrow b{{width:8px;height:8px;border-radius:999px;background:#72a7ff;box-shadow:0 0 18px #72a7ff}}
h1{{max-width:880px;font-size:clamp(34px,5vw,62px);line-height:1.02;letter-spacing:-.052em;margin:16px 0 13px}} .lede{{max-width:760px;color:#c5d0eb;font-size:17px;margin:0 0 28px}}
.meta{{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 29px}} .meta span{{font-size:12px;padding:6px 10px;border:1px solid #31517e;border-radius:999px;color:#b9c9e9;background:#0c1934}}
.canvas{{border:1px solid #27436f;border-radius:25px;background:linear-gradient(145deg,rgba(18,40,83,.9),rgba(7,16,37,.95));box-shadow:0 28px 80px rgba(0,0,0,.3);padding:14px;overflow:auto}} .architecture-svg{{display:block;min-width:860px;width:100%;height:auto}}
.legend{{display:flex;flex-wrap:wrap;gap:11px 18px;padding:19px 4px 8px;margin:0;list-style:none}} .legend li{{color:#bdc9e4;font-size:12px;display:flex;align-items:center;gap:7px}}.legend span,.outline-lane i{{width:9px;height:9px;border-radius:50%;display:inline-block;flex:none}}
.notice{{border-left:3px solid #70a5ff;padding:12px 14px;background:rgba(45,88,162,.16);border-radius:0 10px 10px 0;color:#c5d3f1;font-size:13px;margin:27px 0 38px}} .outline{{border-top:1px solid #284568;padding-top:31px}} .outline>h2{{font-size:21px;letter-spacing:-.02em;margin:0 0 17px}} .outline-grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}}
.outline-lane{{border:1px solid #26446e;background:rgba(13,29,61,.7);border-radius:15px;padding:16px}}.outline-lane h2{{font-size:13px;margin:0 0 13px;display:flex;align-items:center;gap:8px;color:#e7eeff}}.outline-lane article+article{{border-top:1px solid rgba(78,107,153,.45);margin-top:12px;padding-top:12px}}.outline-lane h3{{font-size:13px;line-height:1.25;margin:0 0 4px}}.outline-lane p{{color:var(--muted);font-size:12px;margin:0}}
footer{{color:#8193b8;font-size:11px;margin-top:30px}}@media(max-width:650px){{.shell{{padding:30px 15px 45px}}.lede{{font-size:15px}}.canvas{{margin-inline:-3px;border-radius:18px;padding:8px}}}}
</style></head><body><main class="shell"><div class="eyebrow"><b></b> Source-derived architecture map</div><h1>{escape(title)}</h1><p class="lede">A navigable block diagram built from the document’s own headings and stages. It is generated locally from the original attachment — no page-sized model output is required.</p><div class="meta"><span>Architecture diagram</span><span>{sum(len(nodes) for _lane,nodes in groups)} mapped stages</span><span>{len(groups)} system layers</span></div><section class="canvas">{svg}</section><ul class="legend">{legend}</ul>{notice}<section class="outline"><h2>Component outline</h2><div class="outline-grid">{outline}</div></section><footer>Generated from the attached source document. Labels and component notes are source-derived; this map does not add unverified system claims.</footer></main></body></html>'''


def build_with_meta(
    text: Any,
    *,
    filename: str = "",
    title: str = "",
    source_truncated: bool = False,
    source_total_chars: int | None = None,
    max_output_bytes: int = MAX_OUTPUT_BYTES,
    max_source_chars: int = DEFAULT_MAX_SOURCE_CHARS,
) -> tuple[str, dict[str, Any]]:
    source = _text(text)
    total = len(source)
    rendered = source[:max(1, int(max_source_chars))]
    clipped = total > len(rendered)
    final_title = extract_title(rendered, filename=filename, title=title)
    nodes = _extract_nodes(rendered)
    groups = _group(nodes)
    notice = "<p class=\"notice\"><strong>How to read this:</strong> follow each layer downward. A solid card is a component or stage named in the source; the dashed connectors show the document’s declared flow, not a runtime trace.</p>"
    if clipped or source_truncated:
        notice += "<p class=\"notice\"><strong>Source note:</strong> the source exceeded the safe rendering window, so this map reflects the readable leading structure. The stored original remains unchanged.</p>"
    html = _template(final_title, groups, _diagram_svg(groups), notice)
    # The diagram is deliberately small; still make an explicit cap non-negotiable for callers.
    encoded = html.encode("utf-8")
    if len(encoded) > max_output_bytes:
        raise ValueError("architecture diagram exceeds the artifact size limit")
    meta = DiagramMeta(
        title=final_title,
        source_chars=total,
        rendered_source_chars=len(rendered),
        source_total_chars=source_total_chars,
        source_truncated=bool(source_truncated or clipped),
        nodes=len(nodes),
        lanes=len(groups),
        output_bytes=len(encoded),
    )
    return html, asdict(meta)


def build(text: Any, **kwargs: Any) -> str:
    """Return the HTML alone for callers that do not need the rendering receipt."""
    return build_with_meta(text, **kwargs)[0]
