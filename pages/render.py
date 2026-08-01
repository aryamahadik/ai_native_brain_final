"""Render a Page's blocks to MARKDOWN, on the server, for a machine to read.

WHY THIS EXISTS. A page can now be attached to the AI chat, and the model is text-only, so the page
has to become text. The obvious shortcut — `store._page_text`, which already harvests every visible
string — is the WRONG tool: it concatenates values with no structure, so a heading, a list item and a
table cell all arrive as the same anonymous line. That reads to a model as one undifferentiated
blob, and the one thing a PM's page has that a chat message does not is STRUCTURE (this is a
heading, these three things are a checklist, that is a table of numbers with those column names).
Markdown keeps all of it and every model reads it natively.

IT AGREES WITH `frontend/lib/pageExport.js::blocksToMarkdown`, deliberately and line for line. The
same page can be exported to a .md file from the UI and attached to the chat, and if those two
disagreed the user would be told two different things about one document. When you change one,
change the other — the block-type coverage is pinned by `tools/verify_page_attach.py`.

WHAT IT REFUSES TO INVENT. Three block types hold their content in ANOTHER document — a spreadsheet's
cells live in `page_sheets`, an html_artifact's markup in `page_html_artifacts`, a subpage's body in
its own page row. Those are FETCHED here (the frontend exporter cannot, being synchronous, which is
why it emits a marker instead). Anything genuinely not renderable as text — an image, an uploaded
file, an embed — becomes a NAMED PLACEHOLDER, never silence: a model that is not told a chart exists
will confidently answer as though the page never had one.
"""
import json
import os

# Depth is clamped to 8 by `store._clean_block`; two spaces per level is what the frontend uses.
_INDENT = "  "

# How far a subpage tree is followed. A page can reference its own ancestor, and a naive walk would
# then recurse forever — but the real reason this is small is CONTEXT: the attachment carries the
# page the user picked, not their whole wiki. One level of children is what makes an index page
# useful without turning one click into fifty thousand tokens.
SUBPAGE_DEPTH = int(os.environ.get("PAGES_ATTACH_SUBPAGE_DEPTH", "1"))

# How many child pages one attach may inline. Depth alone does not bound this: an index page with
# fifty children would pull all fifty in at depth 1, and whatever came after them on the parent page
# would then be pushed out by the character cap — the user would have attached a page and silently
# received its appendices instead of its body.
SUBPAGE_MAX = int(os.environ.get("PAGES_ATTACH_SUBPAGE_MAX", "12"))

# ⚠️ 60,000 IS NOT AN ARBITRARY NUMBER — it is what SURVIVES. `storage.store.register` hard-truncates
# `search_text` at 60,000 (storage/store.py:315), and `search_text` is what the preview panel reads
# back after a reload AND what `server.py::_attached_docs` feeds the investigation lane. Rendering to
# `chat_files.MAX_CHARS` (120,000) would mean the model saw a whole page on the first turn and half a
# page on every turn after it, with nothing anywhere saying so. Capping HERE keeps the snapshot
# self-consistent — what was shown, what was stored and what is re-read are the same text — and the
# truncation is DECLARED in the markdown instead of happening invisibly two layers down.
MAX_CHARS = int(os.environ.get("PAGES_ATTACH_MAX_CHARS", "60000"))


def _s(v):
    return "" if v is None else str(v)


def _cell(c):
    """A markdown table cell: pipes escaped, newlines flattened — a raw pipe would silently split the
    row into extra columns and shift every value after it into the wrong header."""
    return _s(c).replace("|", "\\|").replace("\r\n", " ").replace("\n", " ").replace("\r", " ")


def _table_md(header, rows):
    h = list(header or [])
    first = rows[0] if rows else None
    cols = len(h) or (len(first) if isinstance(first, list) else 0)
    if not cols:
        return []
    head = h if h else [f"Col {i + 1}" for i in range(cols)]
    line = lambda a: "| " + " | ".join(_cell(x) for x in a) + " |"      # noqa: E731
    out = [line(head), "| " + " | ".join("---" for _ in head) + " |"]
    for r in (rows or []):
        out.append(line(r if isinstance(r, list) else []))
    return out


def _db_cell(prop, val):
    """One inline-database cell. A select/status cell stores an OPTION ID, so it must be resolved
    through the property's own option list or the model is handed `o_3f9a21` instead of "Blocked"."""
    if val is None:
        return ""
    opts = prop.get("options") if isinstance(prop.get("options"), list) else []

    def name(oid):
        for o in opts:
            if isinstance(o, dict) and (o.get("id") == oid or o.get("name") == oid):
                return _s(o.get("name"))
        return _s(oid)

    t = prop.get("type")
    if t in ("select", "status"):
        return name(val)
    if t == "multi_select":
        return ", ".join(name(v) for v in (val if isinstance(val, list) else [val]))
    if isinstance(val, bool):
        return "Yes" if val else "No"
    if isinstance(val, list):
        parts = [(_s(x.get("name") or x.get("id")) if isinstance(x, dict) else _s(x)) for x in val]
        return ", ".join(p for p in parts if p)
    if isinstance(val, dict):
        try:
            return json.dumps(val, ensure_ascii=False)
        except Exception:                                     # noqa: BLE001
            return ""
    return _s(val)


def _database_md(b):
    props = b.get("props") if isinstance(b.get("props"), list) else []
    rows = b.get("rows") if isinstance(b.get("rows"), list) else []
    if not props:
        return []
    header = [_s(p.get("name") or p.get("id")) for p in props]
    body = [[_db_cell(p, (r.get("cells") or {}).get(p.get("id"))) for p in props]
            for r in rows if isinstance(r, dict)]
    out = []
    if b.get("dbtitle"):
        out += [f"**{_s(b['dbtitle'])}**", ""]
    return out + _table_md(header, body)


# ── spreadsheet (Univer workbook, stored separately in pages/sheets.py) ──────────────────────────
def _sheet_cell_text(c):
    if not isinstance(c, dict):
        return ""
    v = c.get("v")
    if v not in (None, ""):
        return _s(v)                                          # a formula cell's COMPUTED value
    p = c.get("p")
    if isinstance(p, dict):
        ds = ((p.get("body") or {}) if isinstance(p.get("body"), dict) else {}).get("dataStream")
        if ds:
            return _s(ds).rstrip("\r\n")                      # rich text
    return ""


def _sheet_extent(ws):
    cd = (ws or {}).get("cellData") or {}
    max_r, max_c = -1, -1
    for rk, row in cd.items():
        if not isinstance(row, dict):
            continue
        has = False
        for ck, cell in row.items():
            if not _sheet_cell_text(cell):
                continue
            has = True
            try:
                max_c = max(max_c, int(ck))
            except (TypeError, ValueError):
                pass
        if has:
            try:
                max_r = max(max_r, int(rk))
            except (TypeError, ValueError):
                pass
    for m in ((ws or {}).get("mergeData") or []):
        if not isinstance(m, dict):
            continue
        try:
            max_r = max(max_r, int(m.get("endRow")))
            max_c = max(max_c, int(m.get("endColumn")))
        except (TypeError, ValueError):
            pass
    return max_r + 1, max_c + 1


def _sheet_md(wb, title, cap_rows=500, cap_cols=40):
    if not isinstance(wb, dict):
        return []
    sheets = wb.get("sheets") or {}
    order = wb.get("sheetOrder") or list(sheets.keys())
    out = []
    if title:
        out += [f"**{_s(title)} (spreadsheet)**", ""]
    for sid in order:
        ws = sheets.get(sid)
        if not isinstance(ws, dict):
            continue
        nrows, ncols = _sheet_extent(ws)
        if not nrows or not ncols:
            continue
        clipped = nrows > cap_rows or ncols > cap_cols
        nrows, ncols = min(nrows, cap_rows), min(ncols, cap_cols)
        cd = ws.get("cellData") or {}
        if len(order) > 1 and ws.get("name"):
            out += [f"*{_s(ws['name'])}*", ""]
        grid = []
        for r in range(nrows):
            row = cd.get(str(r)) or {}
            grid.append([_sheet_cell_text(row.get(str(c))) for c in range(ncols)])
        # The first row reads as the header — that is how a spreadsheet is almost always laid out.
        out += _table_md(grid[0] if grid else [], grid[1:])
        if clipped:
            # Truncation is DECLARED, never silent — the same rule every evidence receipt here follows.
            out.append(f"*(showing the first {nrows} rows x {ncols} columns of this sheet)*")
        out.append("")
    return out


def _fetch_sheet(sheet_id, target=None):
    """The workbook behind a spreadsheet block, or None.

    `sheets.get_sheet` performs its OWN `_store._can_see` check against the sheet's page and answers
    `{"error": "forbidden"}` rather than raising — so permission is inherited here for free, and the
    error shape must be treated as "no workbook", never fed to the renderer as data.
    """
    try:
        from pages import sheets as _sheets
        res = _sheets.get_sheet(sheet_id, target=target)
        if isinstance(res, dict) and not res.get("error"):
            wb = res.get("workbook")
            return wb if isinstance(wb, dict) else None
    except Exception as e:                                    # noqa: BLE001 — never break a render
        print("[pages.render] sheet fetch failed:", e)
    return None


def _fetch_artifact_title(aid, target=None):
    try:
        from pages import html_artifacts as _ha
        a = _ha.get(aid, target=target)
        if isinstance(a, dict):
            return _s(a.get("title"))
    except Exception:                                         # noqa: BLE001
        pass
    return ""


class _Budget:
    """How many child pages this render may still inline. Threaded through the recursion because the
    limit is per ATTACH, not per level — twelve children of one child is the same problem."""

    __slots__ = ("left",)

    def __init__(self, n):
        self.left = int(n)

    def take(self):
        if self.left <= 0:
            return False
        self.left -= 1
        return True


def render_blocks(blocks, title=None, icon=None, target=None, _seen=None, _depth=0, _budget=None):
    """Blocks -> markdown. Mirrors frontend/lib/pageExport.js::blocksToMarkdown.

    `target` is the workspace DB, threaded through so the spreadsheet/artifact/subpage lookups land
    in the SAME database the page came from (workspace isolation is a contextvar, and a lookup that
    forgot it would read another tenant's data).
    """
    out = []
    if _budget is None:
        _budget = _Budget(SUBPAGE_MAX)
    if title:
        out += [f"# {(icon + ' ') if icon else ''}{title}", ""]
    num = 0
    for b in (blocks or []):
        if not isinstance(b, dict) or not b.get("type"):
            continue
        t = b.get("type")
        indent = _INDENT * max(0, int(b.get("depth") or 0))
        text = _s(b.get("text"))                              # already carries **bold** `code` [t](u)
        if t != "numbered_list_item":
            num = 0

        if t == "heading_1":
            out += [f"# {text}", ""]
        elif t == "heading_2":
            out += [f"## {text}", ""]
        elif t == "heading_3":
            out += [f"### {text}", ""]
        elif t == "bulleted_list_item":
            out.append(f"{indent}- {text}")
        elif t == "numbered_list_item":
            num += 1
            out.append(f"{indent}{num}. {text}")
        elif t == "to_do":
            # The checkbox STATE is the content of a checklist — a to-do rendered without it turns a
            # tracked plan into an undifferentiated list and the model cannot tell done from pending.
            out.append(f"{indent}- [{'x' if b.get('checked') else ' '}] {text}")
        elif t == "toggle":
            out.append(f"{indent}- {text}")
        elif t == "quote":
            out += [f"> {text}", ""]
        elif t == "callout":
            out += [f"> {_s(b.get('icon')) or '💡'} {text}", ""]
        elif t == "code":
            out += ["```" + _s(b.get("language")), text, "```", ""]
        elif t == "divider":
            out += ["---", ""]
        elif t == "equation":
            out += ["$$", _s(b.get("latex")), "$$", ""]
        elif t == "image":
            cap = _s(b.get("caption"))
            out += [f"[image{': ' + cap if cap else ''}]", ""]
        elif t == "bookmark":
            out += [f"[{_s(b.get('title')) or _s(b.get('url'))}]({_s(b.get('url'))})", ""]
        elif t == "storage_file":
            out.append(f"{indent}- [attached file: {_s(b.get('name')) or 'file'}]")
        elif t == "table":
            out += _table_md(b.get("header"), b.get("rows")) + [""]
        elif t == "database":
            out += _database_md(b) + [""]
        elif t == "spreadsheet":
            wb = _fetch_sheet(b.get("sheet_id"), target) if b.get("sheet_id") else None
            md = _sheet_md(wb, _s(b.get("title")) or "Spreadsheet") if wb else []
            out += md if md else [f"[spreadsheet: {_s(b.get('title')) or 'untitled'} "
                                  f"— no readable cells]", ""]
        elif t == "html_artifact":
            # The markup itself is NOT inlined: it is a rendered web page, and pasting a document of
            # HTML into the model's context buys nothing but tokens. Name it so the model knows the
            # page has one (§0bq keeps the same rule for the PDF/clipboard exporters).
            ttl = _s(b.get("title")) or _fetch_artifact_title(b.get("artifact_id"), target) or "Web page"
            out += [f"[interactive web page: {ttl}]", ""]
        elif t == "subpage":
            label = _s(b.get("label")) or "Untitled"
            ico = _s(b.get("icon"))
            out.append(f"{indent}- {(ico + ' ') if ico else ''}{label} (sub-page)")
            child = _render_subpage(b.get("page_id"), target, _seen, _depth, _budget)
            if child:
                out += ["", child, ""]
        elif t in ("embed", "initiative_view"):
            if b.get("label"):
                out += [f"> {_s(b.get('label'))}", ""]
        elif t == "table_of_contents":
            pass                                              # derived from the headings themselves
        elif t == "synced":
            if text:
                out.append(text)
        elif t == "paragraph":
            out.append(text if text.strip() else "")
        else:
            # A type in BLOCK_TYPES that nobody taught this renderer. It used to fall in with
            # paragraph, which renders `text` — and a new block type is exactly the kind that carries
            # its content somewhere OTHER than `text`, so it would have become a blank line with
            # nothing anywhere saying a block had been dropped. Name it instead; G1 fails first.
            out.append(text if text.strip() else f"[unsupported block: {t}]")

    md = "\n".join(out)
    while "\n\n\n" in md:
        md = md.replace("\n\n\n", "\n\n")
    # `.strip()` here was WRONG: leading whitespace is significant in markdown. A page whose first
    # block is an indented list item had its indent removed, silently flattening the nesting — and
    # only for the FIRST line, so it looked correct in every multi-block test. Strip blank LINES.
    return md.strip("\n").rstrip()


def _render_subpage(pid, target, seen, depth, budget):
    """Inline a child page's body, bounded by SUBPAGE_DEPTH, a per-attach count, and a cycle guard."""
    if not pid or depth >= SUBPAGE_DEPTH or not budget.take():
        return ""
    seen = set(seen or ())
    if pid in seen:                                           # a page can link its own ancestor
        return ""
    seen.add(pid)
    try:
        from pages import store as _store
        page = _store.get_page(pid, target=target)            # _can_see is enforced INSIDE get_page
    except Exception as e:                                    # noqa: BLE001
        print("[pages.render] subpage fetch failed:", e)
        return ""
    if not page:
        return ""
    body = render_blocks(page.get("blocks") or [], target=target, _seen=seen, _depth=depth + 1,
                         _budget=budget)
    if not body:
        return ""
    head = _s(page.get("title")) or "Untitled"
    return f"<<< sub-page: {head} >>>\n{body}\n<<< end of sub-page: {head} >>>"


def render_page(page, target=None):
    """A full page (as returned by `store.get_page`) -> markdown, truncation declared.

    Returns {markdown, chars, truncated, blocks}. Never raises.
    """
    try:
        md = render_blocks(page.get("blocks") or [], title=_s(page.get("title")) or "Untitled",
                           icon=_page_icon_char(page), target=target)
    except Exception as e:                                    # noqa: BLE001 — a page must never 500 the chat
        print("[pages.render] render failed:", e)
        md = f"# {_s(page.get('title')) or 'Untitled'}\n\n[this page could not be rendered: "\
             f"{type(e).__name__}]"
    n = len(md)
    truncated = n > MAX_CHARS
    if truncated:
        md = md[:MAX_CHARS].rstrip() + f"\n\n*(truncated — showing the first {MAX_CHARS:,} of {n:,} "\
                                       f"characters of this page)*"
    return {"markdown": md, "chars": n, "truncated": truncated,
            "blocks": len(page.get("blocks") or [])}


def _page_icon_char(page):
    """Only a real emoji icon belongs in the markdown title. A page icon can also be `img:<url>` or
    `logo:<id>` (§0bt), and putting either of those literal strings in front of the title would read
    to the model as part of the page's name."""
    ico = _s(page.get("icon"))
    return "" if (not ico or ico.startswith(("img:", "logo:"))) else ico
