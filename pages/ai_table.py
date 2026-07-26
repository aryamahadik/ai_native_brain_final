"""pages.ai_table — "Fill with AI" for a Pages database block: prompt build + STRICT response validation.

Why this is its own module: the logic is PURE (no DB, no HTTP, no model client), so it is unit-testable
on its own and `server.py` keeps only a thin route that does
`build_messages(...) → _pages_ai_complete(...) → parse_response(...)`.

WHAT THE FEATURE HAS TO DO (and what the old single-shot prompt could not):

  1. GENERATE — an empty table. The model returns the FULL target column schema *and* the rows, so a
     request like "top 5 competitors with pricing and market share" changes BOTH the columns and the
     row count. The old version could only ADD columns to the block's placeholder schema, so a fresh
     database (which ships with placeholder `Name`/`Status` columns and 2 BLANK rows) kept a useless
     empty Status column and appended below the blanks.
  2. EDIT — a populated table, driven by a follow-up instruction. Three kinds of change, any mix:
       · new COLUMNS            ("add a column for founding year")
       · appended ROWS          ("add 3 more rows")
       · UPDATED CELLS on rows that already exist — the capability that was entirely missing. Adding
         a "Founding year" column is useless if the existing rows are left blank in it.
     Existing rows are addressed by the 1-based `#` index we hand the model in the context, which the
     frontend maps back to concrete row ids, so the change lands as a DIFF: untouched cells are never
     rewritten and rows the model didn't mention are never touched.
  3. ROW COUNT FROM THE QUERY — the number the USER named wins ("top 10 competitors" → 10 rows),
     parsed deterministically from the instruction. There is no Rows spinner any more: with no
     number anywhere, `count=0` means the MODEL decides how many rows its research actually
     supports, rather than being pushed toward a UI default.

NOTHING MALFORMED IS EVER RETURNED. `parse_response` validates every column (name/type/options), every
cell (normalized to its column's native JSON type), and every row reference (an int inside the context
range) — anything else is dropped, and a response that is not a usable object raises so the caller can
report a clean failure instead of writing junk into the user's page.
"""

import json
import re

# The database property types the AI is allowed to create. Mirrors `_PAGE_DB_TYPES` in server.py and
# `AI_COL_TYPES` in components/pages/PageDatabase.js — all three must agree.
DB_TYPES = ("text", "number", "select", "status", "multi_select", "date", "checkbox", "url", "email", "phone")
OPTION_TYPES = ("select", "status", "multi_select")

MAX_COLS = 12          # a table stays readable; matches MAX_DB_COLS in PageDatabase.js
MAX_ROWS = 50          # hard ceiling on rows added in ONE request (the instruction may ask for fewer/more)
CONTEXT_ROWS = 30      # existing rows shown to the model (and therefore addressable by `updates`)
MAX_UPDATES = 60


# ── value normalization ────────────────────────────────────────────────────────────────────────────
def normalize_value(value, ptype):
    """Coerce a model-returned cell into its column's native JSON type. Returns None/'' rather than
    raising — the frontend's `coerceCellValue` treats an empty value as "skip this cell"."""
    if ptype == "checkbox":
        if isinstance(value, bool):
            return value
        return str(value or "").strip().lower() in {"true", "yes", "1", "y", "checked", "✓"}
    if ptype == "number":
        if isinstance(value, bool):
            return None
        try:
            number = float(str(value).replace(",", "").strip().lstrip("$€£"))
        except (TypeError, ValueError):
            return None
        return int(number) if number.is_integer() else number
    if ptype == "multi_select":
        if isinstance(value, str):
            # tolerate a comma-separated string where the JSON sub-array was requested
            value = [part.strip() for part in value.split(",") if part.strip()]
        if not isinstance(value, list):
            return []
        return [str(item).strip()[:80] for item in value if str(item).strip()][:20]
    if isinstance(value, list):
        value = value[0] if value else ""
    if isinstance(value, (dict,)):
        return ""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    return str(value).strip()[:400]


def _clean_columns(columns):
    """Validate the CURRENT schema the frontend sent → [{name, type, options:[str]}], deduped by name."""
    out, seen = [], set()
    for col in (columns or [])[:MAX_COLS]:
        if not isinstance(col, dict):
            continue
        name = str(col.get("name") or "").strip()[:120]
        if not name or name.lower() in seen:
            continue
        ctype = col.get("type") if col.get("type") in DB_TYPES else "text"
        opts = []
        for o in (col.get("options") or []):
            on = str((o.get("name") if isinstance(o, dict) else o) or "").strip()[:80]
            if on and on not in opts:
                opts.append(on)
        out.append({"name": name, "type": ctype, "options": opts[:40]})
        seen.add(name.lower())
    return out


def _clean_context_rows(rows):
    """Existing rows as the model sees them: 1-based `#` index + a short display value per column.
    The index is the ONLY handle the model gets on an existing row — `updates`/`delete_rows` use it."""
    out = []
    for i, row in enumerate(rows or []):
        if len(out) >= CONTEXT_ROWS:
            break
        item = {"#": i + 1}
        if isinstance(row, dict):
            for key, value in list(row.items())[:MAX_COLS]:
                if str(key) == "#":
                    continue
                item[str(key)[:120]] = ("" if value is None else str(value))[:200]
        out.append(item)
    return out


# ── prompt ─────────────────────────────────────────────────────────────────────────────────────────
_TYPE_MENU = ", ".join(DB_TYPES)

_SYSTEM = (
    "You design and edit database tables. Reply with ONE JSON object and NOTHING else — no prose, no "
    "markdown, no code fences.\n"
    "Schema:\n"
    '{"columns":[{"name":str,"type":str,"options":[str]}],'
    '"rows":[{"<Column Name>":value}],'
    '"updates":[{"row":int,"cells":{"<Column Name>":value}}],'
    '"delete_rows":[int]}\n'
    "Rules:\n"
    f"- type is one of: {_TYPE_MENU}. Include \"options\" only for select/status/multi_select.\n"
    "- Every cell uses its column's native JSON type: number/checkbox native, date as YYYY-MM-DD, "
    "select/status one option name, multi_select an array of option names, everything else a short string.\n"
    "- \"row\" in updates and the integers in delete_rows are the \"#\" index of an EXISTING row.\n"
    "- Include a key only when you have something for it; omit it or send [] otherwise.\n"
    "- Ground every value in the instruction. Never invent a column the instruction does not imply."
)


def _col_line(col):
    if col["options"] and col["type"] in ("select", "status"):
        return f'- "{col["name"]}" ({col["type"]}): exactly one of {col["options"]}'
    if col["options"] and col["type"] == "multi_select":
        return f'- "{col["name"]}" (multi_select): an array of zero or more of {col["options"]}'
    shape = {
        "number": "a JSON number", "date": "an ISO date (YYYY-MM-DD)", "checkbox": "a JSON boolean",
        "url": "a URL", "email": "an email", "phone": "a phone number",
        "multi_select": "an array of short strings",
    }.get(col["type"], "a short string (a few words at most)")
    return f'- "{col["name"]}" ({col["type"]}): {shape}'


# A number the USER named in the instruction — resolved deterministically instead of trusting the
# prompt alone, because "the number in my query wins" must not depend on the model reading a rule.
# Both shapes people actually type: a leading quantifier ("top 10 …", "add 3 more") and a trailing
# noun ("10 rows", "5 records"). Written as words ("three") is deliberately NOT parsed — an
# unrecognised phrasing falls through to "you decide", which is the safe default, not a wrong number.
_COUNT_LEAD_RX = re.compile(
    r"\b(?:top|first|best|latest|newest|add|append|give me|list|show me|generate|create|return|another)\s+"
    r"(\d{1,3})\b", re.I)
_COUNT_TRAIL_RX = re.compile(r"\b(\d{1,3})\s+(?:more\s+)?(?:rows?|records?|entries|items|results|lines)\b", re.I)


def _explicit_row_count(instruction):
    """The row count the instruction explicitly asks for, else 0 (= the AI decides)."""
    text = str(instruction or "")
    for rx in (_COUNT_TRAIL_RX, _COUNT_LEAD_RX):     # the trailing "N rows" form is the least ambiguous
        m = rx.search(text)
        if m:
            try:
                n = int(m.group(1))
            except (TypeError, ValueError):
                continue
            if n > 0:
                return min(MAX_ROWS, n)
    return 0


def build_messages(*, columns=None, rows=None, instruction="", count=0, mode="auto",
                   row_count=0, propose_columns=True, extra_context=""):
    """Build the chat messages + the parse context. Returns `(messages, ctx)`; hand `ctx` to
    `parse_response` so the reply is validated against the exact schema the model was shown.

    `count=0` (the default) means "the AI decides how many rows the answer needs" — there is no
    spinner in the UI any more. A number the USER named in the instruction still wins: it is parsed
    deterministically by `_explicit_row_count` rather than left to the prompt alone."""
    cols = _clean_columns(columns)
    ctx_rows = _clean_context_rows(rows)
    inst = str(instruction or "").strip()[:800]
    # explicit user number > explicit caller number > 0 (= AI decides)
    count = _explicit_row_count(inst) or (max(1, min(MAX_ROWS, int(count))) if count else 0)
    have_rows = max(int(row_count or 0), len(ctx_rows))
    mode = (mode or "auto").strip().lower()
    if mode not in ("generate", "edit"):
        mode = "edit" if have_rows > 0 else "generate"
    room = max(0, MAX_COLS - len(cols))
    propose = bool(propose_columns) and (mode == "generate" or room > 0)

    existing = "\n".join(_col_line(c) for c in cols) or "(none yet)"
    # ROW COUNT: with no number anywhere, the MODEL decides from what it actually knows about the
    # subject — a padded/truncated round number is worse than the real answer. A number the user
    # named is resolved into `count` above and becomes a hard requirement.
    row_rule = (
        (f'ROW COUNT: return EXACTLY {count} rows — the instruction asks for that many. '
         f'Never more than {MAX_ROWS}.') if count else
        ('ROW COUNT: YOU decide how many rows the answer needs, from your own research on the subject. '
         'If the instruction names a number ("top 10 …", "add 3 rows"), return EXACTLY that many. '
         'Otherwise return every row the subject genuinely has — no padding, no truncating to a round '
         f'number. Never more than {MAX_ROWS}.')
    )

    if mode == "generate":
        col_rule = (
            f'COLUMNS: return the COMPLETE column list this table should have (at most {MAX_COLS}), in order. '
            'The table holds no data yet, so this list REPLACES the current one: keep an existing column '
            'that suits the instruction — reusing its EXACT name — and leave out any leftover placeholder '
            'that does not.'
        ) if propose else 'COLUMNS: return [] — use ONLY the existing columns above.'
        usr = (
            "Build a table.\n"
            f"Current columns (placeholders — the table is empty):\n{existing}\n\n"
            f"Instruction: {inst or '(none — invent a small, plausible, realistic table)'}\n\n"
            f"{col_rule}\n{row_rule}\n"
            'Return ONE JSON object with "columns" and "rows". Leave "updates" and "delete_rows" empty.'
        )
    else:
        col_rule = (
            f'COLUMNS: list ONLY columns that do not exist yet (at most {room}). Reuse an existing column by '
            'its EXACT name; never duplicate or rename one. Return [] if the instruction adds no column.'
        ) if propose else 'COLUMNS: return [] — the table is already at its column limit.'
        rows_json = json.dumps(ctx_rows)[:4000] if ctx_rows else ""
        # The worked example is load-bearing: without it the model reliably ADDS a column and leaves it
        # blank on every existing row ("add a column for founding year" → an empty column), which is the
        # single most common follow-up edit.
        fill_rule = (
            'UPDATES: to set cells on a row that ALREADY exists, use "updates": '
            '{"row": <that row\'s #>, "cells": {"<Column>": value}} — only the cells that change.\n'
            'CRITICAL: if you add a column, you MUST also return one update per existing row filling that '
            'column, so it is never left blank. Example — adding "Founding year" to 2 existing rows:\n'
            '{"columns":[{"name":"Founding year","type":"number"}],"rows":[],'
            '"updates":[{"row":1,"cells":{"Founding year":2013}},{"row":2,"cells":{"Founding year":2012}}],'
            '"delete_rows":[]}\n'
            'Never re-send an existing row inside "rows".\n'
        ) if ctx_rows else ""
        usr = (
            "Edit this existing table.\n"
            f"Columns:\n{existing}\n"
            + (f"\nExisting rows ({have_rows} total, first {len(ctx_rows)} shown; \"#\" is each row's "
               f"handle):\n{rows_json}\n" if ctx_rows else "")
            + f"\nInstruction: {inst}\n\n"
            f"{col_rule}\n"
            'ROWS: put NEW rows to append in "rows". ' + row_rule + " Return [] if none are asked for.\n"
            + fill_rule
            + 'DELETE_ROWS: only when the instruction asks to remove rows; otherwise [].\n'
            'Return ONE JSON object.'
        )

    # OPTIONAL extra context (e.g. the raw initiative this page is about) rides AFTER the task so it
    # can never displace the instruction. The caller frames it; we only carry it.
    if extra_context:
        usr = f"{usr}{extra_context}"

    ctx = {"cols": cols, "mode": mode, "count": count, "room": room,
           "propose": propose, "n_context_rows": len(ctx_rows)}
    return [{"role": "system", "content": _SYSTEM}, {"role": "user", "content": usr}], ctx


# ── response validation ────────────────────────────────────────────────────────────────────────────
def _first_json_object(text):
    """The first COMPLETE JSON object in the response (tolerates a fence or leading prose)."""
    decoder = json.JSONDecoder()
    src = text or ""
    for i, ch in enumerate(src):
        if ch != "{":
            continue
        try:
            value, _ = decoder.raw_decode(src[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            return value
    return None


def _first_json_array(text):
    decoder = json.JSONDecoder()
    src = text or ""
    for i, ch in enumerate(src):
        if ch != "[":
            continue
        try:
            value, _ = decoder.raw_decode(src[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(value, list):
            return value
    return None


def _cells(obj, types):
    """Keep only keys that name a real column; normalize each value to that column's type."""
    out = {}
    if not isinstance(obj, dict):
        return out
    lower = {name.lower(): name for name in types}
    for key, value in obj.items():
        name = lower.get(str(key).strip().lower())      # tolerate a case/whitespace drift in the key
        if not name:
            continue
        out[name] = normalize_value(value, types[name])
    return out


def parse_response(raw, ctx):
    """Validate a model reply against `ctx` → {columns, rows, updates, delete_rows, mode, replace_columns}.

    Raises ValueError when the reply contains no usable JSON — the caller must then report a failure
    rather than write anything, so a malformed table can never reach the page."""
    obj = _first_json_object(raw)
    if obj is None:
        arr = _first_json_array(raw)                     # tolerate a bare rows array
        if arr is None:
            raise ValueError("model did not return a JSON object")
        obj = {"rows": arr}

    cols = ctx.get("cols") or []
    mode = ctx.get("mode") or "edit"
    generate = mode == "generate"
    room = MAX_COLS if generate else int(ctx.get("room") or 0)
    existing_by_lower = {c["name"].lower(): c for c in cols}

    # ── columns ────────────────────────────────────────────────────────────────────────────────────
    # GENERATE: the model returns the FULL target schema (it may reuse an existing column by name).
    # EDIT:     it returns only NEW columns; an existing name is dropped so nothing is duplicated.
    out_cols, taken = [], set()
    if ctx.get("propose"):
        for c in (obj.get("columns") or []):
            if len(out_cols) >= room:
                break
            if isinstance(c, str):
                c = {"name": c}
            if not isinstance(c, dict):
                continue
            name = str(c.get("name") or "").strip()[:120]
            key = name.lower()
            if not name or key in taken:
                continue
            if key in existing_by_lower:
                if not generate:
                    continue                              # EDIT: never re-add an existing column
                name = existing_by_lower[key]["name"]      # GENERATE: reuse the exact existing name
            ctype = c.get("type") if c.get("type") in DB_TYPES else (
                existing_by_lower[key]["type"] if key in existing_by_lower else "text")
            opts = []
            if ctype in OPTION_TYPES:
                for o in (c.get("options") or []):
                    on = str((o.get("name") if isinstance(o, dict) else o) or "").strip()[:80]
                    if on and on not in opts:
                        opts.append(on)
            out_cols.append({"name": name, "type": ctype, "options": [{"name": o} for o in opts[:40]]})
            taken.add(key)

    # the type map every returned cell is normalized against (existing schema + whatever we just accepted)
    types = {c["name"]: c["type"] for c in cols}
    for c in out_cols:
        types[c["name"]] = c["type"]

    # In GENERATE the returned list REPLACES the schema — but only if it is usable; otherwise we keep
    # the current columns rather than leave the table with none.
    replace_columns = bool(generate and out_cols)

    # ── rows to append ─────────────────────────────────────────────────────────────────────────────
    out_rows = []
    for item in (obj.get("rows") if isinstance(obj.get("rows"), list) else []):
        if len(out_rows) >= MAX_ROWS:
            break
        row = _cells(item, types)
        if any(v not in (None, "", []) for v in row.values()):
            out_rows.append(row)

    # ── updates to EXISTING rows (1-based `#`, must fall inside the context we showed the model) ────
    n_ctx = int(ctx.get("n_context_rows") or 0)
    out_updates, seen_rows = [], set()
    if not generate and n_ctx:
        for item in (obj.get("updates") if isinstance(obj.get("updates"), list) else []):
            if len(out_updates) >= MAX_UPDATES:
                break
            if not isinstance(item, dict):
                continue
            try:
                idx = int(item.get("row"))
            except (TypeError, ValueError):
                continue
            if idx < 1 or idx > n_ctx or idx in seen_rows:
                continue
            cells = item.get("cells")
            if not isinstance(cells, dict):
                # tolerate a flat shape: {"row": 2, "Founding year": 1999}
                cells = {k: v for k, v in item.items() if str(k) not in ("row", "#", "cells")}
            cells = _cells(cells, types)
            cells = {k: v for k, v in cells.items() if v not in (None, "", [])}
            if not cells:
                continue
            out_updates.append({"row": idx, "cells": cells})
            seen_rows.add(idx)

    # ── deletions (indices only; never in generate mode) ───────────────────────────────────────────
    out_del = []
    if not generate and n_ctx:
        for value in (obj.get("delete_rows") if isinstance(obj.get("delete_rows"), list) else []):
            try:
                idx = int(value)
            except (TypeError, ValueError):
                continue
            if 1 <= idx <= n_ctx and idx not in out_del:
                out_del.append(idx)
        out_del = sorted(out_del)[:n_ctx]

    return {
        "columns": out_cols,
        "rows": out_rows,
        "updates": out_updates,
        "delete_rows": out_del,
        "mode": mode,
        "replace_columns": replace_columns,
    }
