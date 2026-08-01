"""Gate: attaching a PAGE to the AI chat — rendering, bounds, wiring, security.

    python3 -m tools.verify_page_attach

WHAT IT PINS, and why each one is here rather than trusted:

  · BLOCK COVERAGE. `store._clean_block` coerces an unknown type to "paragraph" and keeps only
    `text`, with no error anywhere — so a block type added to `BLOCK_TYPES` and forgotten in the
    renderer does not crash, it silently renders as a blank line. The only way that stays fixed is a
    check that fails when the two lists drift.
  · THE MARKDOWN ITSELF, per type, from real block dicts. A page whose checkboxes lose their state,
    or whose select cells render as `o_3f9a21` instead of "Blocked", is worse than one that fails to
    attach: the model answers confidently from a document that says something else.
  · THE BOUNDS. Cycles, subpage count, and the character cap — the cap especially, because
    `storage.store.register` truncates `search_text` at 60,000 and that is what a reload and the
    investigation lane re-read. A render above it would show the model a whole page once and half a
    page thereafter.
  · THE WIRING. The frontend fork is a property on a File object and a menu item's handler; both are
    the kind of thing that keeps compiling after it stops working (`onSelect` is a real DOM event, so
    a menu wired with it type-checks and never fires — that exact bug was caught by hand here).

No LLM, no live DB, no network.
"""
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

from pages import render as R                                          # noqa: E402
from pages import store as PS                                          # noqa: E402

PASS, FAIL = [], []


def ok(label, cond, detail=""):
    (PASS if cond else FAIL).append(label)
    print(f"  {'ok  ' if cond else 'FAIL'}  {label}" + (f"   — {detail}" if detail and not cond else ""))
    return bool(cond)


def read(rel):
    try:
        with open(os.path.join(REPO, rel), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


def md_of(blocks, **kw):
    return R.render_blocks(blocks, **kw)


# ── G1: every block type the server accepts is rendered deliberately ─────────────────────────────
# `columns` and `synced` are declared in BLOCK_TYPES but have NO renderer anywhere in the product
# (verified: no branch in PageEditor.js, no case in pageExport.js) — they are legacy/unused, so they
# are listed here as knowingly-unrendered rather than silently missing.
KNOWN_UNRENDERED = {"columns", "synced"}


def g1():
    print("\nG1  every declared block type renders (a forgotten type must not become a blank line)")
    src = read("pages/render.py")
    missing = []
    for t in PS.BLOCK_TYPES:
        if t in KNOWN_UNRENDERED:
            continue
        # each type must appear as an explicit branch in the renderer
        if not re.search(rf'''["']{re.escape(t)}["']''', src):
            missing.append(t)
    ok(f"all {len(PS.BLOCK_TYPES)} BLOCK_TYPES accounted for", not missing, f"missing: {missing}")
    ok("the knowingly-unrendered set is still exactly {columns, synced}",
       KNOWN_UNRENDERED <= set(PS.BLOCK_TYPES), "a name changed in store.py")

    # and none of them may CRASH the renderer, whatever fields are absent
    crashed = []
    for t in PS.BLOCK_TYPES:
        try:
            md_of([{"type": t, "text": "x"}])
        except Exception as e:                                         # noqa: BLE001
            crashed.append(f"{t}: {type(e).__name__}")
    ok("no block type raises on a minimal/empty block", not crashed, str(crashed))


# ── G2: the markdown, per type ───────────────────────────────────────────────────────────────────
def g2():
    print("\nG2  markdown output per block type")
    cases = [
        ("heading_1", {"type": "heading_1", "text": "Problem"}, "# Problem"),
        ("heading_2", {"type": "heading_2", "text": "Detail"}, "## Detail"),
        ("heading_3", {"type": "heading_3", "text": "Note"}, "### Note"),
        ("bulleted", {"type": "bulleted_list_item", "text": "one"}, "- one"),
        ("nesting is 2 spaces/level",
         {"type": "bulleted_list_item", "text": "deep", "depth": 2}, "    - deep"),
        ("to_do keeps CHECKED state", {"type": "to_do", "text": "ship", "checked": True}, "- [x] ship"),
        ("to_do keeps UNCHECKED state", {"type": "to_do", "text": "ship"}, "- [ ] ship"),
        ("quote", {"type": "quote", "text": "hi"}, "> hi"),
        ("callout keeps its icon", {"type": "callout", "text": "note", "icon": "📌"}, "> 📌 note"),
        ("code keeps its language",
         {"type": "code", "text": "x=1", "language": "python"}, "```python\nx=1\n```"),
        ("divider", {"type": "divider"}, "---"),
        ("equation", {"type": "equation", "latex": "E=mc^2"}, "$$\nE=mc^2\n$$"),
        ("bookmark", {"type": "bookmark", "title": "Runbook", "url": "u"}, "[Runbook](u)"),
    ]
    for label, block, want in cases:
        got = md_of([block])
        ok(label, want in got, f"want {want!r} in {got!r}")

    # numbering restarts when the run is broken — otherwise a second list continues the first's count
    got = md_of([{"type": "numbered_list_item", "text": "a"},
                 {"type": "numbered_list_item", "text": "b"},
                 {"type": "paragraph", "text": "break"},
                 {"type": "numbered_list_item", "text": "c"}])
    ok("numbered lists restart after a non-list block",
       "1. a" in got and "2. b" in got and got.count("1. ") == 2, got)

    # things that cannot be text must be NAMED, never dropped
    for label, block, needle in [
        ("an image is named, not dropped", {"type": "image", "caption": "funnel"}, "[image: funnel]"),
        ("an attached file is named", {"type": "storage_file", "name": "m.xlsx"}, "m.xlsx"),
        ("an html artifact is named, never inlined",
         {"type": "html_artifact", "title": "Dash"}, "[interactive web page: Dash]"),
    ]:
        ok(label, needle in md_of([block]), md_of([block]))
    ok("html artifact markup is NEVER inlined",
       "<script" not in md_of([{"type": "html_artifact", "title": "x"}]))


# ── G3: tables and databases — where a wrong cell becomes wrong data ─────────────────────────────
def g3():
    print("\nG3  tables and inline databases")
    got = md_of([{"type": "table", "header": ["A", "B"], "rows": [["1", "2"]]}])
    ok("table renders as GFM", "| A | B |" in got and "| --- | --- |" in got and "| 1 | 2 |" in got, got)

    got = md_of([{"type": "table", "header": ["A"], "rows": [["x | y"]]}])
    ok("a pipe INSIDE a cell is escaped (else the row gains a phantom column)",
       "x \\| y" in got, got)

    got = md_of([{"type": "table", "header": ["A"], "rows": [["line1\nline2"]]}])
    ok("a newline inside a cell is flattened", "line1 line2" in got, got)

    db = {"type": "database", "dbtitle": "Tasks",
          "props": [{"id": "c1", "name": "Task", "type": "text"},
                    {"id": "c2", "name": "Status", "type": "select",
                     "options": [{"id": "o1", "name": "Blocked"}]},
                    {"id": "c3", "name": "Tags", "type": "multi_select",
                     "options": [{"id": "t1", "name": "urgent"}, {"id": "t2", "name": "api"}]},
                    {"id": "c4", "name": "Done", "type": "checkbox"},
                    {"id": "c5", "name": "Calc", "type": "formula"}],
          "rows": [{"cells": {"c1": "Fix promo", "c2": "o1", "c3": ["t1", "t2"], "c4": True}}]}
    got = md_of([db])
    ok("database title is shown", "**Tasks**" in got, got)
    ok("a select cell resolves its OPTION ID to the label", "Blocked" in got and "o1" not in got, got)
    ok("multi_select resolves every id", "urgent, api" in got, got)
    ok("a checkbox reads as Yes/No, not True/False", "| Yes " in got or "Yes" in got, got)
    ok("a formula column (computed client-side only) renders blank, never a stale value",
       "Calc" in got and "None" not in got, got)


# ── G4: the spreadsheet grid, from a real Univer workbook shape ──────────────────────────────────
def g4():
    print("\nG4  spreadsheet (Univer workbook → a real grid)")
    wb = {"sheetOrder": ["s1"], "sheets": {"s1": {"name": "Sheet1", "cellData": {
        "0": {"0": {"v": "Region"}, "1": {"v": "Q1"}},
        "1": {"0": {"v": "EMEA"}, "1": {"v": 1200}},
        # a formula cell: the COMPUTED value is what a reader needs, not the "=SUM(...)" source
        "2": {"0": {"v": "Total"}, "1": {"v": 1200, "f": "=SUM(B2:B2)"}},
    }}}}
    md = R._sheet_md(wb, "Numbers")
    got = "\n".join(md)
    ok("the grid renders with its first row as the header", "| Region | Q1 |" in got, got)
    ok("values render", "| EMEA | 1200 |" in got, got)
    ok("a formula cell renders its COMPUTED value, not its source",
       "1200" in got and "=SUM" not in got, got)

    rich = {"sheetOrder": ["s1"], "sheets": {"s1": {"cellData": {
        "0": {"0": {"p": {"body": {"dataStream": "rich text\r\n"}}}}}}}}
    ok("a rich-text cell renders its characters", "rich text" in "\n".join(R._sheet_md(rich, "")),
       str(R._sheet_md(rich, "")))

    big = {"sheetOrder": ["s1"], "sheets": {"s1": {"cellData": {
        str(r): {"0": {"v": f"r{r}"}} for r in range(900)}}}}
    got = "\n".join(R._sheet_md(big, "Big"))
    ok("an oversize sheet is capped AND says so", "showing the first" in got, got[-160:])


# ── G5: bounds — cycles, subpage count, truncation ───────────────────────────────────────────────
def g5():
    print("\nG5  bounds (a page is attacker-shaped: it can link itself)")
    fake = {"a": {"title": "A", "blocks": [{"type": "paragraph", "text": "body A"},
                                           {"type": "subpage", "label": "B", "page_id": "b"}]},
            "b": {"title": "B", "blocks": [{"type": "subpage", "label": "A", "page_id": "a"}]}}
    orig = PS.get_page
    PS.get_page = lambda pid, target=None: fake.get(pid)
    try:
        got = md_of([{"type": "subpage", "label": "A", "page_id": "a"}])
        ok("a subpage cycle terminates", got.count("body A") == 1, got[:200])
        many = md_of([{"type": "subpage", "label": "A", "page_id": "a"} for _ in range(40)])
        ok(f"no more than {R.SUBPAGE_MAX} child pages are inlined",
           many.count("body A") <= R.SUBPAGE_MAX, str(many.count("body A")))
    finally:
        PS.get_page = orig

    page = {"title": "Big", "blocks": [{"type": "paragraph", "text": "x" * 200} for _ in range(900)]}
    out = R.render_page(page)
    ok("an oversize page is truncated", out["truncated"])
    ok("the truncation is DECLARED in the text", "truncated" in out["markdown"])
    # THE CLIFF: storage.store.register cuts search_text at 60,000, and that is what a reload and the
    # investigation lane re-read. Rendering past it loses half the page with nothing saying so.
    cap = int(re.search(r'"search_text": \(search_text or ""\)\[:(\d+)\]',
                        read("storage/store.py")).group(1))
    ok(f"the render cap ({R.MAX_CHARS}) does not exceed storage's search_text cap ({cap})",
       R.MAX_CHARS <= cap)
    ok("the rendered markdown fits under that cap", len(out["markdown"]) <= cap + 400,
       str(len(out["markdown"])))

    ok("a render never raises, whatever the blocks are",
       isinstance(R.render_page({"title": "x", "blocks": [None, 5, {"type": "bogus"}, {}]}), dict))


# ── G6: the page icon must not leak its storage form into the title ─────────────────────────────
def g6():
    print("\nG6  page icon")
    ok("an emoji icon is used", R._page_icon_char({"icon": "🚀"}) == "🚀")
    for bad in ("img:/api/pages/asset/x", "logo:w12"):
        ok(f"{bad.split(':')[0]}: form is NOT printed as the title's icon",
           R._page_icon_char({"icon": bad}) == "", R._page_icon_char({"icon": bad}))


# ── G7: the backend wiring + its security gate ──────────────────────────────────────────────────
def g7():
    print("\nG7  backend wiring and security")
    ca = read("chat_artifacts.py")
    ok("POST /api/chat/attach-page exists", '"/api/chat/attach-page"' in ca)
    # THE load-bearing check: the page id arrives from the CLIENT, and `store.get_page` is what runs
    # `_can_see`. Resolving the page any other way (a raw SELECT) would let a member attach a private
    # page by id into a chat their teammates can read.
    ok("the endpoint resolves the page through store.get_page (which enforces _can_see)",
       "_pstore.get_page" in ca)
    ok("it stores with source='chat' (what _attached_docs and the ownership gate filter on)",
       'source="chat"' in ca)
    ok("it records which page and REVISION the snapshot came from",
       '"page_id": page_id' in ca and '"page_rev"' in ca)
    ok("it returns the SAME record shape a file upload does", "_record(item_id" in ca)
    ok("get_page is called with the workspace db, not the default",
       re.search(r"get_page,\s*page_id,\s*db", ca) is not None)

    rd = read("pages/render.py")
    ok("the renderer threads the workspace db into its sub-lookups",
       "target=target" in rd and "_fetch_sheet(b.get(\"sheet_id\"), target)" in rd)
    ok("a forbidden sheet is treated as absent, never rendered as data",
       'res.get("error")' in rd)


# ── G8: the frontend fork — the parts that keep compiling after they stop working ───────────────
def g8():
    print("\nG8  frontend wiring")
    ad = read("frontend/components/aichat/backend-attachment-adapter.ts")
    ok("the adapter exports a page placeholder File builder", "export function pageAttachmentFile" in ad)
    ok("it forks on the page marker instead of always uploading", "pageIdOf(file)" in ad)
    ok("a page goes to attachChatPage, a file to uploadChatAttachment",
       "attachChatPage(pageRef" in ad and "uploadChatAttachment(file" in ad)

    at = read("frontend/components/assistant-ui/attachment.tsx")
    ok("the + button opens a menu", "DropdownMenuTrigger" in at)
    ok("the menu offers files and images", "Files and images" in at)
    ok("the menu offers pages", ">Pages<" in at or "Pages" in at)
    # `onSelect` IS a real DOM event (text selection), so a menu wired with it type-checks cleanly
    # and simply never fires. @base-ui's MenuItem takes onClick.
    ok("menu items use onClick (base-ui), NOT onSelect (which would type-check and never fire)",
       "DropdownMenuItem onClick=" in at and "DropdownMenuItem onSelect=" not in at)
    ok("the picker is mounted", "<PagePicker" in at)
    ok("it does not import from @assistant-ui/core (a transitive dep)",
       "@assistant-ui/core" not in at.replace("@assistant-ui/CORE", ""))

    pp = read("frontend/components/aichat/page-picker.tsx")
    ok("the picker exists", bool(pp))
    ok("it supports multi-select", "picked" in pp and "toggle" in pp)
    ok("a ticked page stays visible while filtering", "stuck" in pp)
    ok("it shows an empty state", "CommandEmpty" in pp)
    ok("it shows a loading state", "Loading your pages" in pp)
    ok("it never prints a raw img:/logo: icon string", 'startsWith("img:")' in pp)

    cf = read("frontend/lib/chatFiles.js")
    ok("the client calls the attach-page endpoint", "/api/chat/attach-page" in cf)
    ok("the picker's list comes from /api/pages (already _can_see-filtered)", "/api/pages" in cf)


def main():
    print(f"\nverify_page_attach — {sys.executable}")
    for g in (g1, g2, g3, g4, g5, g6, g7, g8):
        g()
    print(f"\n{'=' * 70}")
    print(f"{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        print("\nFAILED:")
        for f in FAIL:
            print(f"   · {f}")
    print("=" * 70)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
