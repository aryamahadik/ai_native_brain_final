"""Curated schema overlay — parse the markdown schema doc into structured field metadata.

The doc (`schemas/integrations_schema.md`, originally delivered as amplitude.md) concatenates
ALL 18 integrations: per integration a run of `## <stream> — <endpoint>` sections each with a
`| Field | Type | Description | Nullable | Enum/Format | Notes |` table, optional
`### <stream>.<subpath> (...)` nested-field tables, and `**Edge cases & exceptions...**` notes,
closed by a `## Sources` boundary. Integration boundaries are the `## Sources` lines; each
block's slug is identified by matching its stream names against the live catalog
(`integration_streams`) — grounded, never guessed.

This is the CURATED layer (rich human descriptions, nullability, enums, edge-cases). It is
MERGED onto the discovered-from-real-data layer in field_discovery: discovery proves a field
exists + its real shape; the overlay annotates it. A field in the overlay but absent from real
data is marked documented-but-unseen (shown, flagged); a field in real data but not the overlay
still shows (discovery is the source of truth for existence).
"""
import os
import re

from . import db

DEFAULT_DOC = os.environ.get(
    "INGEST_SCHEMA_DOC",
    "/Users/aryamahadik/Documents/final_ai_brain/schemas/integrations_schema.md")

_SKIP_SECTIONS = {
    "cross-object relationships & identifiers",
    "integration-wide exceptions, gotchas & dynamic fields",
    "sources", "shared: user object", "shared sub-object reference",
    "pagination (all list endpoints)", "shared sub-object reference",
}

_cache = {"path": None, "mtime": None, "data": None}


def _strip_cell(c):
    return c.strip().strip("`").replace("\\|", "|").strip()


def _split_row(line):
    # a markdown table row: | a | b | c |
    parts = line.strip().strip("|").split("|")
    return [_strip_cell(p) for p in parts]


def _is_divider(line):
    return bool(re.match(r"^\s*\|?\s*:?-{2,}", line)) and set(line.strip()) <= set("|-: ")


def _parse_nullable(cell):
    c = (cell or "").strip().lower()
    if c.startswith("yes") or c.startswith("optional") or "nullable" in c:
        return True
    if c.startswith("no") or c.startswith("required") or c.startswith("never"):
        return False
    return None


def _parse_field_table(lines, i):
    """At a header row `| Field | Type | ... |`, parse rows → list of field dicts. Returns
    (fields, next_index). Column layout is positional: 0=field 1=type 2=desc 3=nullable
    4=enum/format 5=notes (extra columns appended to notes)."""
    header = _split_row(lines[i])
    low = [h.lower() for h in header]
    if not (low and low[0] in ("field", "key", "property", "name", "field name")):
        return None, i + 1          # ALWAYS advance — caller continues; never re-hit same line
    # find column indices by fuzzy name. CRITICAL: do NOT default `type` to column 1 — many
    # sub-tables are 2-column `| Field | What it means |` with NO type column, and defaulting
    # to col 1 grabbed the DESCRIPTION as the type (the gdrive `capabilities` → type 'can' bug).
    def col(*names):
        for n in names:
            for j, h in enumerate(low):
                if n in h:
                    return j
        return None
    ti = col("type")
    di = col("description", "desc", "mean", "what", "summary")
    if di is None:
        di = 2 if ti is not None else 1     # no type col → col 1 is the description
    ci = {"type": ti, "desc": di,
          "null": col("nullable", "optional", "required"),
          "fmt": col("enum", "format", "units", "values"),
          "notes": col("notes", "note")}
    j = i + 1
    if j < len(lines) and _is_divider(lines[j]):
        j += 1
    fields = []
    while j < len(lines):
        ln = lines[j]
        if not ln.strip().startswith("|"):
            break
        if _is_divider(ln):
            j += 1
            continue
        cells = _split_row(ln)
        if not cells or not cells[0]:
            j += 1
            continue
        name = cells[0]
        def get(idx):
            return cells[idx] if (idx is not None and idx < len(cells)) else ""
        fields.append({
            "name": name,
            "type": get(ci["type"]),
            "description": get(ci["desc"]),
            "nullable": _parse_nullable(get(ci["null"])),
            "format": get(ci["fmt"]),
            "notes": get(ci["notes"]),
        })
        j += 1
    return fields, j


def _parse(path):
    text = open(path, encoding="utf-8").read()
    lines = text.split("\n")
    n = len(lines)

    # catalog for slug identification
    stream2slug = {}
    try:
        # The stream catalog is GLOBAL config → the atmos config DB (db.q), NOT BRAIN_DB.
        for r in db.q("SELECT integration_slug, stream FROM integration_streams"):
            stream2slug.setdefault(r["stream"], set()).add(r["integration_slug"])
    except Exception:
        pass

    # integration boundaries
    bounds = [i for i, l in enumerate(lines) if l.strip().lower() == "## sources"]
    blocks, start = [], 0
    for end in bounds + ([n] if (not bounds or bounds[-1] < n - 1) else []):
        blocks.append((start, end))
        start = end + 1

    overlay = {}
    for (bstart, bend) in blocks:
        # collect stream sections in this block
        sections = []  # (stream_name, endpoint, header_idx)
        for i in range(bstart, min(bend, n)):
            m = re.match(r"^##\s+(.+)$", lines[i])
            if not m:
                continue
            raw = m.group(1).strip()
            name = re.split(r"\s+[—–-]\s+", raw)[0].strip()
            if name.lower() in _SKIP_SECTIONS or name.lower().startswith("shared"):
                continue
            endpoint = ""
            em = re.search(r"`([^`]+)`", raw)
            if em:
                endpoint = em.group(1)
            sections.append((name, endpoint, i))
        if not sections:
            continue
        # identify slug by voting stream names against the catalog
        votes = {}
        for name, _, _ in sections:
            for slug in stream2slug.get(name, []):
                votes[slug] = votes.get(slug, 0) + 1
        slug = max(votes, key=votes.get) if votes else None
        if not slug:
            continue
        ov = overlay.setdefault(slug, {})
        # parse each stream section [header_idx, next_header_or_block_end)
        for k, (sname, endpoint, hidx) in enumerate(sections):
            send = sections[k + 1][2] if k + 1 < len(sections) else bend
            stream_fields, subfields, edge_cases, source = {}, {}, [], ""
            i = hidx + 1
            while i < min(send, n):
                ln = lines[i]
                # main field table
                if ln.strip().startswith("|") and ("field" in ln.lower() or "key" in ln.lower()
                                                    or "property" in ln.lower()):
                    fields, i = _parse_field_table(lines, i)
                    if fields:
                        for f in fields:
                            stream_fields.setdefault(f["name"], f)
                    continue
                # nested subfield section: ### stream.path (...)
                sm = re.match(r"^###\s+([\w.$\[\]]+)", ln)
                if sm and "." in sm.group(1):
                    parent = sm.group(1).split(".", 1)[1].rstrip(".")
                    # find the next table under this ### and parse it
                    t = i + 1
                    while t < min(send, n) and not (lines[t].strip().startswith("|")
                                                    and ("key" in lines[t].lower() or "field" in lines[t].lower()
                                                         or "property" in lines[t].lower())):
                        if lines[t].startswith("###") or lines[t].startswith("##"):
                            break
                        t += 1
                    if t < min(send, n) and lines[t].strip().startswith("|"):
                        sub, next_i = _parse_field_table(lines, t)
                        if sub:
                            subfields[parent] = sub
                        i = next_i              # advance PAST the sub-table so the main-table
                        continue                # branch can't re-grab it as flat top-level fields
                    i += 1
                    continue
                # edge cases bullets
                if re.match(r"^\*\*Edge cases", ln):
                    t = i + 1
                    while t < min(send, n) and not lines[t].startswith("**Source") and not lines[t].startswith("##"):
                        b = lines[t].strip()
                        if b.startswith("- "):
                            edge_cases.append(b[2:].strip())
                        t += 1
                    i = t
                    continue
                if ln.startswith("**Source"):
                    sm2 = re.search(r"(https?://\S+)", ln)
                    if sm2:
                        source = sm2.group(1)
                i += 1
            ov[sname] = {
                "endpoint": endpoint,
                "fields": stream_fields,
                "subfields": subfields,
                "edge_cases": edge_cases,
                "source": source,
            }
    return overlay


def load(path=None):
    """Parsed overlay {slug: {stream: {fields, subfields, edge_cases, endpoint, source}}}, cached."""
    path = path or DEFAULT_DOC
    if not os.path.exists(path):
        return {}
    mtime = os.path.getmtime(path)
    if _cache["path"] == path and _cache["mtime"] == mtime and _cache["data"] is not None:
        return _cache["data"]
    data = _parse(path)
    _cache.update(path=path, mtime=mtime, data=data)
    return data


def for_stream(slug, stream, path=None):
    """Curated metadata for one (slug, stream), or None."""
    return (load(path).get(slug) or {}).get(stream)
