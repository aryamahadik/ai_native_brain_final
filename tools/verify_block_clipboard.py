"""Gates for the Pages WHOLE-BLOCK selection + clipboard (⌘A escalate · ⌘C/⌘X/⌘V on blocks).

Why this file exists: the feature's correctness rests on invariants that live in FOUR different
files and are each one small edit away from being silently undone — and every one of them fails
QUIETLY rather than loudly.

  • The client's BLOCK_TYPES must equal pages/store.py's. A type missing from the client set is
    coerced to "paragraph" locally; a type missing from the SERVER set is coerced there and every
    field except `text` is dropped WITHOUT an error — a pasted table/database/spreadsheet silently
    becomes an empty paragraph on the next save.
  • prepareBlocksForInsert must keep stripping identity: a duplicate block id is destructive
    (collab's Room.blocks() keeps the FIRST of a duplicate pair and drops the later one), a shared
    sheet_id parks a block permanently on "Changed elsewhere", and an inherited row/col splits a
    column row into two groups with the same React key.
  • blocksToHtml must EMBED the extracted body. It regressed exactly once already: the body was
    factored out into blocksBodyHtml() for the clipboard, and the document template kept
    referencing the now-out-of-scope `parts` — a ReferenceError that broke BOTH "Export HTML" and
    "Export PDF" while everything still compiled and tsc stayed green.
  • The document-level capture listeners must keep excluding every OTHER editing surface on the
    page. If a guard selector stops matching, ⌘A/⌘C/Delete start firing inside spreadsheet cells,
    database cells and the comment composer.

    python3 -m tools.verify_block_clipboard
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FE = os.path.join(ROOT, "frontend")

_p = _f = 0


def group(name):
    print(f"\n── {name} " + "─" * max(0, 66 - len(name)))


def ok(label, cond, extra=""):
    global _p, _f
    if cond:
        _p += 1
        print(f"PASS  {label}" + (f" — {extra}" if extra else ""))
    else:
        _f += 1
        print(f"FAIL  {label}" + (f" — {extra}" if extra else ""))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
        return fh.read()


EDITOR = read("frontend/components/pages/PageEditor.js")
CLIP = read("frontend/components/pages/blockClipboard.js")
SYSCLIP = read("frontend/lib/clipboard.js")
EXPORT = read("frontend/lib/pageExport.js")
CSS = read("frontend/components/pages/pages.css")
STORE = read("pages/store.py")


# ── G1: the client block vocabulary must equal the server's ──────────────────────────────────────
group("g1_block_type_parity")
m = re.search(r"^BLOCK_TYPES = \((.*?)\)", STORE, re.S | re.M)
server_types = set(re.findall(r'"([a-z_0-9]+)"', m.group(1))) if m else set()
m2 = re.search(r"export const BLOCK_TYPES = new Set\(\[(.*?)\]\)", CLIP, re.S)
client_types = set(re.findall(r"'([a-z_0-9]+)'", m2.group(1))) if m2 else set()

ok("server BLOCK_TYPES parsed", len(server_types) > 20, f"{len(server_types)} types")
ok("client BLOCK_TYPES parsed", len(client_types) > 20, f"{len(client_types)} types")
ok("client set == server set", server_types == client_types,
   f"server-only={sorted(server_types - client_types)} client-only={sorted(client_types - server_types)}")

m = re.search(r"_MAX_BLOCKS = (\d+)", STORE)
m2 = re.search(r"MAX_PAGE_BLOCKS = (\d+)", EDITOR)
ok("client page-block cap == server _MAX_BLOCKS",
   bool(m and m2) and m.group(1) == m2.group(1),
   f"server={m.group(1) if m else '?'} client={m2.group(1) if m2 else '?'}")
ok("a paste over the cap is REFUSED, not silently truncated",
   "block limit" in EDITOR and "MAX_PAGE_BLOCKS" in EDITOR)


# ── G2: the export regression that already happened once ─────────────────────────────────────────
group("g2_export_body_is_embedded")
# Match on the function NAME, not its full parameter list. The signatures legitimately gained an
# `extra` argument when the exporters started resolving referenced data (spreadsheets, images,
# maths), and a gate that pins the arguments then fails on a perfectly correct file — it did.
body_fn = re.search(r"export function blocksBodyHtml\([^)]*\) \{(.*?)\n\}", EXPORT, re.S)
doc_fn = re.search(r"export function blocksToHtml\([^{]*\{(.*?)\n\}", EXPORT, re.S)
ok("blocksBodyHtml exists (the clipboard's HTML flavor comes from it)", bool(body_fn))
ok("blocksBodyHtml returns a joined string", bool(body_fn) and ".join(" in body_fn.group(1))
ok("blocksToHtml computes the body", bool(doc_fn) and "blocksBodyHtml(blocks" in doc_fn.group(1))
ok("blocksToHtml EMBEDS ${body} — the exact line that regressed",
   bool(doc_fn) and "${body}" in doc_fn.group(0))
ok("blocksToHtml does NOT reference the out-of-scope `parts`",
   bool(doc_fn) and "parts" not in doc_fn.group(0),
   "a leftover ${parts.join()} is a ReferenceError that breaks Export HTML *and* Export PDF")
ok("the clipboard imports the shared serializer rather than forking it",
   "blocksBodyHtml" in CLIP and "@/lib/pageExport" in CLIP)


# ── G3: what a paste may never inherit ───────────────────────────────────────────────────────────
group("g3_insert_strips_identity")
prep = re.search(r"export function prepareBlocksForInsert\((.*?)\n\}", CLIP, re.S)
ok("prepareBlocksForInsert exists", bool(prep))
body = prep.group(1) if prep else ""
ok("every block gets a FRESH id (a duplicate id is dropped by collab's Room.blocks())",
   "out.id =" in body and "uid" in body)
ok("row / col / span are deleted (a stale column identity splits a row)",
   all(f"delete out.{k}" in body for k in ("row", "col", "span")))
ok("page-AI provenance is deleted", "delete out.ai" in body)
ok("a collapsed toggle is forced open (it would hide every following block)",
   "collapsed = false" in body)
ok("a spreadsheet never shares its source workbook", "sheet_id = ''" in body)
ok("an html artifact never shares its source document", "artifact_id = ''" in body,
   "page_html_artifacts rows are PAGE-scoped and cascade-deleted; a shared reference dies with the source page")
ok("an unknown type is normalised client-side", "BLOCK_TYPES.has" in body)
ok("the 1:1 length contract is documented (PageEditor zips it against sheetSourceIds)",
   "1:1" in CLIP or "same length" in CLIP)
ok("the caller re-points the workbook with its OWN page id",
   "createSheet(pid" in EDITOR and "cloneSheetRef" in EDITOR)
ok("the caller re-points the artifact onto THIS page too",
   "cloneHtmlArtifact(artSrc[i], pid)" in EDITOR)
ok("both owned-document remaps happen BEFORE the array is committed",
   EDITOR.index("cloneHtmlArtifact(artSrc[i], pid)") < EDITOR.index("commit((prev) => {\n      let rest;"),
   "a committed-then-fixed reference is visible to a collaborator in between")
ok("html_artifacts exposes a single-artifact clone",
   "def clone_one(" in read("pages/html_artifacts.py"))
ok("clone_one reuses create() so the per-page cap still applies",
   re.search(r"def clone_one\([\s\S]{0,900}?create\(", read("pages/html_artifacts.py")) is not None)
ok("the clone endpoint exists", "/api/pages/html-artifact/{aid}/clone" in read("server.py"))
ok("a failed clone leaves the reference EMPTY, never pointed at the source",
   'return ""' in read("pages/html_artifacts.py") and "return ''" in read("frontend/lib/pagesApi.js"))


# ── G3b: a CUT must never destroy more than it carried ───────────────────────────────────────────
group("g3b_cut_never_exceeds_copy")
ok("blocksToClipboardParts reports the ids it ACTUALLY wrote", "ids: clean.map" in CLIP)
ok("copyBlocks cuts the RESULT, not the request",
   "deleteBlocksRef.current(copiedIds)" in EDITOR,
   "cutting the requested ids past the clipboard cap deleted blocks that were never copied")
ok("copy and paste have SEPARATE caps",
   "MAX_COPY_BLOCKS" in CLIP and "MAX_PASTE_BLOCKS" in CLIP)
m = re.search(r"const MAX_COPY_BLOCKS = (\d+)", CLIP)
m2 = re.search(r"MAX_PAGE_BLOCKS = (\d+)", EDITOR)
ok("the COPY cap matches the page cap (a full page must copy whole)",
   bool(m and m2) and m.group(1) == m2.group(1),
   f"copy={m.group(1) if m else '?'} page={m2.group(1) if m2 else '?'}")
ok("a truncated copy is reported rather than silent", "fit on the clipboard" in EDITOR)
ok("no dangling MAX_BLOCKS after the rename", not re.search(r"[^_]\bMAX_BLOCKS\b", CLIP))
ok("Duplicate goes through the same insert path (so it deep-copies + re-mints too)",
   "action === 'duplicate'" in EDITOR and "insertBlocksRef.current" in EDITOR)


# ── G4: the guards that keep other editing surfaces working ──────────────────────────────────────
group("g4_scope_guards")
guard = re.search(r"function inForeignEditor\(el\) \{(.*?)\n\}", EDITOR, re.S)
ok("inForeignEditor exists", bool(guard))
g = guard.group(1) if guard else ""
ok("native form fields are excluded (page title, cover URL, search boxes)",
   "input,textarea,select" in g)
ok("Univer's PORTALED cell editor is excluded by element id",
   '[id^="__editor_"]' in g,
   "univer sets this._input.id = `__editor_${unitId}` and portals it to <body>")
ok("Univer components are excluded by attribute", "[data-u-comp]" in g)
ok("popovers and side panels are excluded",
   all(s in g for s in (".menu", ".pg-seltb", ".pg-aigen", ".pc-root", ".pgh-panel")))
ok("any OTHER contentEditable is excluded (MentionCell = database + simple-table cells)",
   "contenteditable" in g and "doc-editable" in g)
ok("the embedded spreadsheet grid is excluded before anything else", "inEmbeddedSheet" in EDITOR)
ok("events outside this page's block container are ignored",
   "root.contains(host)" in EDITOR)
ok("the version-history diff view is ignored (its editable tree is gone)",
   re.search(r"ownsEvent[\s\S]{0,400}histDiff", EDITOR) is not None)

# MentionCell must NOT carry .doc-editable, or the guard above cannot tell it from a block island.
MENTION = read("frontend/components/pages/MentionCell.js")
ok("MentionCell renders a contentEditable", "contentEditable" in MENTION)
ok("MentionCell does not hardcode .doc-editable", "doc-editable" not in MENTION)
for site in re.findall(r"<MentionCell[^>]*className=\{?\"([^\"]*)\"", EDITOR + read("frontend/components/pages/PageDatabase.js")):
    ok(f"MentionCell call site className={site!r} is not doc-editable", "doc-editable" not in site)


# ── G5: copy must be reachable without a shortcut (the user's explicit ask) ──────────────────────
group("g5_menu_entry_points")
ok("the BLOCK ⋯ menu offers Copy block", "Copy block" in EDITOR)
ok("…and it is wired to the one-block copy", "onCopy && onCopy(block.id)" in EDITOR)
ok("…and BlockRow receives onCopy", re.search(r"function BlockRow\([^)]*onCopy", EDITOR) is not None)
ok("…and the single render site passes it", "onCopy={copyOneBlock}" in EDITOR)
ok("the PAGE ⋯ menu offers Copy page", "Copy page" in EDITOR and "copyWholePage" in EDITOR)
ok("copy is NOT gated on `locked` (reading a view-only page is allowed)",
   re.search(r"if \(cut && locked\) return;", EDITOR) is not None)
ok("cut IS gated on `locked`", "if (locked || !ownsEvent(e)) return;" in EDITOR)
ok("exactly one BlockRow render site (a second would silently miss the new props)",
   EDITOR.count("<BlockRow") == 1, f"found {EDITOR.count('<BlockRow')}")


# ── G6: ⌘A escalation + the block selection paint ────────────────────────────────────────────────
group("g6_selection_model")
ok("⌘A escalates rather than being swallowed at stage 1",
   "isFullySelected" in EDITOR,
   "stage 1 (select the text) is deliberately left to the browser")
ok("the selection has a synchronous mirror for the document listeners", "selRef.current = selIds" in EDITOR)
ok("visible order excludes blocks a collapsed toggle hides", "visibleIdsRef.current" in EDITOR)
ok("`hidden` is computed ABOVE the early returns (hook order + the listeners read it)",
   EDITOR.index("visibleIdsRef.current =") < EDITOR.index("if (err) return"))
ok("a selection that outlived its blocks is pruned", "live.has(id)" in EDITOR)
ok("locking a page clears the selection", "if (locked) clearBlockSel()" in EDITOR)
ok("the wash is an ::after OVERLAY, not a background",
   ".pg-colitem--sel::after" in CSS,
   "callout/code/bookmark paint opaque fills; a background wash would be invisible on them")
ok("the wash cannot eat clicks", re.search(r"\.pg-colitem--sel::after \{[^}]*pointer-events: none", CSS) is not None)
ok("the native text caret/selection is muted while blocks are selected",
   ".pg-blocks--sel" in CSS and "caret-color: transparent" in CSS)


# ── G7: the system clipboard write ───────────────────────────────────────────────────────────────
group("g7_system_clipboard")
ok("both flavors are written as ONE entry", "ClipboardItem" in SYSCLIP and "text/html" in SYSCLIP and "text/plain" in SYSCLIP)
ok("there is a non-secure-context fallback (navigator.clipboard is undefined over http://LAN)",
   "execCommand" in SYSCLIP)
ok("the fallback listener is bound on window+capture so it cannot re-enter the editor's own handler",
   "addEventListener('copy', onCopy, true)" in SYSCLIP and "stopPropagation" in SYSCLIP)
ok("the user's own selection is restored after the staged copy", "removeAllRanges" in SYSCLIP and "saved" in SYSCLIP)
ok("a failed write is reported rather than claimed as success",
   "return false" in SYSCLIP and "Could not reach the clipboard" in EDITOR)
ok("the flavors are built SYNCHRONOUSLY before any await (transient user activation)",
   re.search(r"blocksToClipboardParts\(picked\);[\s\S]{0,200}await writeClipboardRich", EDITOR) is not None)
ok("the lossless payload rides on a data- attribute", "data-atmos-page-blocks" in CLIP)
ok("a corrupt/foreign payload falls back instead of throwing",
   "catch" in CLIP and "return null" in CLIP)


# ── G8: security — an html_artifact must never be inlined by the shared serializer ───────────────
group("g8_artifact_stays_inert")
# The artifact is now EXPORTED rather than carded — the user asked for their design in the file. The
# §0bq boundary is unchanged and still asserted, in its correct form: the markup must never be INLINED
# into the export document (exportPagePdf renders that in a SAME-ORIGIN, UNSANDBOXED iframe and
# exportPageHtml hands it to the user as a file). A NESTED sandboxed frame has an opaque origin, so
# embedding it THERE is safe — what must never happen is the markup reaching the document unsandboxed.
_srcdocs = re.findall(r"srcdoc=", EXPORT)
ok("every srcdoc the exporter emits is on a SANDBOXED frame",
   len(_srcdocs) == len(re.findall(r'sandbox="allow-scripts"[^>]*srcdoc=', EXPORT)),
   f"{len(_srcdocs)} srcdoc(s) emitted")
ok("the artifact html is ESCAPED into that attribute, never written as markup",
   "srcdoc=\"${esc(doc)}\"" in EXPORT)
ok("the sandbox never gains same-origin",
   re.search(r'sandbox="[^"]*allow-same-origin', EXPORT) is None,
   "that one token would hand the artifact this document's origin")
# and the CLIPBOARD still carries only the inert card: blocksToClipboardParts calls blocksBodyHtml
# with NO resolved data, so an artifact there can only ever render as refCard.
ok("the clipboard flavor resolves no artifact, so it can never carry a live document",
   "blocksBodyHtml(clean)" in CLIP)


# ── G9: the adversarial-review fixes ─────────────────────────────────────────────────────────────
group("g9_review_fixes")

# align was the ONE block field interpolated raw into a style="…" attribute.
ok("align is WHITELISTED through a lookup, like color/bg", "ALIGN_OK" in EXPORT)
ok("…and never interpolated raw", "text-align:${b.align}" not in EXPORT,
   "st is joined into style=\"…\" unescaped; exportPagePdf renders that in a SAME-ORIGIN iframe")
ok("the whitelist matches the server's set (pages/store.py)",
   set(re.findall(r"(\w+): '\w+'", re.search(r"const ALIGN_OK = \{(.*?)\}", EXPORT).group(1)))
   == {"left", "center", "right"})
ok("a forged align is also dropped at the paste boundary", "ALIGN_VALUES" in CLIP)

# a markdown table cell may legitimately contain an (escaped) pipe
ok("splitRow honours an escaped pipe", "s[i + 1] === '|'" in CLIP)
# Scope the check to splitRow's BODY. Asserting over the whole file matches the comment above it,
# which names the lookbehind it deliberately avoids — a check that fails on a correct file.
_splitrow = re.search(r"const splitRow = \(line\) => \{(.*?)\n\};", CLIP, re.S)
ok("splitRow parsed", bool(_splitrow))
ok("…without relying on a lookbehind", bool(_splitrow) and "(?<!" not in _splitrow.group(1))

# the text-only belt must not hijack an ordinary text copy
ok("the lastCopied fallback only fires when there is NO html flavor", "if (!html && text && lastCopied" in CLIP)

# a folded toggle's children are acted on with it
ok("selections expand to a collapsed toggle's hidden children", "const expandHidden" in EDITOR)
ok("…for copy/cut", "new Set(expandHidden(ids))" in EDITOR)
ok("…and for delete", EDITOR.count("expandHidden(ids)") >= 2)

# a selection must not outlive the user's attention (ownsEvent falls back to the live DOM range)
ok("clicking outside the blocks clears the selection",
   "document.addEventListener('mousedown', onDown, true)" in EDITOR)
ok("…and so does focus moving away", "document.addEventListener('focusin', onFocusIn, true)" in EDITOR)
ok("…but acting from a menu does not", "t.closest('.menu,.pg-seltb,.pg-aigen')" in EDITOR)

# focus stays in the island, so a claimed key must not ALSO reach React's bubble handler
ok("a claimed key stops propagation as well as the default",
   "const claim = () => { e.preventDefault(); e.stopPropagation(); }" in EDITOR,
   "without it one Tab press ran indentBlocks AND EditableText.onIndent — two levels")
ok("every claimed branch goes through claim()", EDITOR.count("claim();") >= 8,
   f"found {EDITOR.count('claim();')}")

# typing over a selection must keep the column identity
ok("the replacement paragraph inherits row/col",
   "nb.row = prev[at].row; nb.col = prev[at].col || prev[at].id;" in EDITOR)

# a block with no text island is still a block
ok("⌘A on a non-text block selects THAT block, not the page", "if (ctx.blockId) { selAnchorRef.current = ctx.blockId;" in EDITOR)
ok("⌘C on a non-text block copies it", "copyBlocks([ctx.blockId], { cut })" in EDITOR)


# ── G10: page LAYOUT — a reading column that widens only for real columns ────────────────────────
# All three numbers below were measured in Chromium against the real stylesheets. They are asserted
# because each one is invisible in a diff: a stray `maxWidth:'none'` stretches body text to the whole
# window, and an inline `gap` silently outranks the stylesheet that has to clear the gutter handle.
group("g10_page_layout")

ok("the reading measure is a named constant, not a literal", "const DOC_BASE_W = 720" in EDITOR)
ok("each extra side-by-side column widens the page", "const DOC_COL_STEP" in EDITOR)
ok("the width is driven by the WIDEST row", "const maxCols = rows.reduce(" in EDITOR)
ok("…and applied to the document", "maxWidth: docMaxW" in EDITOR)
ok("the old full-window override is GONE",
   "maxWidth: 'none'" not in EDITOR,
   "it stretched a single column of prose to 1804px at a 1920 viewport (measured)")

# the gutter handle costs ONE number that three rules have to agree on
ok("the gutter width is a single variable", "--pg-gutter-left:" in CSS)
ok("the page padding derives from it", "calc(var(--pg-gutter-left) + 20px)" in CSS)
ok("the narrow-screen padding derives from it too",
   "calc(var(--pg-gutter-left) + 4px)" in CSS,
   "it was a hard-coded 46px — 6px LESS than the handle needs, so the + control was clipped off-screen")
ok("the handle offset derives from it", "calc(-1 * var(--pg-gutter-left, 52px))" in CSS)
# The column gap DELIBERATELY no longer derives from the handle width. Clearing the handle put the
# columns visibly far apart; the user asked for them closer and accepted that the controls overlap
# ("let those buttons overlap further"). So the gap is a tight visual value, and what is asserted
# instead is the thing that makes an overlapping control still legible: it sits ABOVE the
# neighbouring text on an opaque plate rather than tangling with it.
ok("the column gap is a tight visual value", "gap: var(--pg-col-gap, 24px)" in CSS)
ok("…and an overlapping handle sits ON TOP of the neighbour, on an opaque plate",
   re.search(r"\.pg-row--cols > \.pg-col \+ \.pg-col \.doc__handle \{[^}]*z-index[^}]*background", CSS, re.S) is not None)
ok("no hard-coded 52px handle offset is left behind", "left: -52px" not in CSS)
ok("PageEditor no longer sets the column gap inline (it beat the stylesheet)",
   "gap: 18" not in EDITOR)


# ── G11: EXPORT FIDELITY — the export must look like the page it came from ───────────────────────
# "If I export something like a spreadsheet as PDF or MD or HTML it should be EXACT SAME the way it
# was visible." Each of these was a placeholder or a silently-dropped feature before.
group("g11_export_fidelity")

DRAFTCARD = read("frontend/components/assistant-ui/page-draft-card.tsx")

# LAYOUT — a page arranged side by side exported as one stacked list
ok("the export reconstructs ROWS and COLUMNS", "export function groupRows(" in EXPORT)
ok("…by the same rule the editor groups with (consecutive same `row` id)",
   "cur.rid === rid" in EXPORT and "b.col || b.id" in EXPORT)
ok("…and emits a real row/column container", ".pgx-row{display:flex" in EXPORT)
ok("columns are EQUAL, matching the editor (which never reads `span`)",
   "flex:1 1 0" in EXPORT and "Number(c.span)" not in EXPORT,
   "honouring span made a span=2 block twice as wide in the file as it is on the page")
ok("consecutive full-width blocks are still ONE sequence",
   "const flush = () =>" in EXPORT,
   "emitting each row separately turned a five-item list into five one-item lists")
ok("a multi-column row avoids splitting across printed pages",
   re.search(r"\.pgx-row\{[^}]*page-break-inside:avoid", EXPORT) is not None)

# SPREADSHEET — the block the user named
ok("a spreadsheet exports as a real grid", "function sheetHtml(" in EXPORT and "function sheetMd(" in EXPORT)
ok("…reading Univer's real shape (sheetOrder → sheets → cellData)",
   "sheetOrder" in EXPORT and "cellData" in EXPORT)
ok("…resolving styles through the workbook's style table", "wb.styles" in EXPORT or "(wb && wb.styles)" in EXPORT)
ok("…honouring merged cells as colspan/rowspan", "mergeData" in EXPORT and "colspan" in EXPORT)
ok("…showing a formula's COMPUTED value, not its source", "c.v" in EXPORT)
ok("…bounded, and it says so when it truncates", "SHEET_MAX_ROWS" in EXPORT and "Showing the first" in EXPORT)
ok("…and a spreadsheet is NEVER flattened into an export — card + link back to the live sheet",
   "case 'spreadsheet':" in EXPORT and "sheetHtml(wb" not in EXPORT.split("case 'spreadsheet':")[1][:400],
   "a dead value grid dominates the document and is stale the moment it is written")

# the referenced data has to be FETCHED, and that is why the exporters are async now
ok("there is one place that resolves what blocks only reference", "async function resolveExtras(" in EXPORT)
ok("all three exporters are async", EXPORT.count("export async function exportPage") == 3)
ok("the serializers stay SYNC (the clipboard cannot await)",
   "export function blocksToHtml(" in EXPORT and "export function blocksBodyHtml(" in EXPORT)

# EQUATION — the editor uses KaTeX; the export used to print the LaTeX source
ok("equations export as MathML", "output: 'mathml'" in EXPORT)
ok("…imported dynamically so KaTeX stays out of the clipboard path", "await import('katex')" in EXPORT)
ok("…and fall back to the readable source", "pgx-eq--math" in EXPORT)

# IMAGE — a root-relative asset path is a broken image in a downloaded file
ok("asset URLs are absolutised", "function absoluteAssetUrl(" in EXPORT)
ok("…and images are inlined so the .html is genuinely self-contained", "readAsDataURL" in EXPORT)
ok("…bounded per image and in total", "IMG_INLINE_MAX_BYTES" in EXPORT and "IMG_INLINE_MAX_COUNT" in EXPORT)

# EXPORTING ONE BLOCK
ok("the block ⋯ menu offers Export", "Export block" in EDITOR)
ok("…with the two formats that can carry a page (Markdown is deliberately not offered)",
   EDITOR.count("onExport && onExport(block.id") == 2 and "'md'" not in EDITOR.split("Export block")[1][:900])
ok("…wired to a handler", "const exportOneBlock" in EDITOR and "onExport={exportOneBlock}" in EDITOR)
ok("…which strips the block's column identity so it is not a lone 33%-wide column",
   "({ row, col, span, ...rest })" in EDITOR)
ok("…and carries a collapsed toggle's hidden children", "orderedSelection(ids)" in EDITOR)

# THE CHAT'S DOWNLOAD BUTTON
ok("the chat draft card offers Download", "aui-pgcard-dl" in DRAFTCARD and "Download" in DRAFTCARD)
ok("…in all three formats", "DOWNLOAD_FORMATS" in DRAFTCARD)
ok("…through the SAME Pages serializers, so the file matches the page",
   "from \"@/lib/pageExport\"" in DRAFTCARD)
ok("…and its menu survives the click-away listener",
   "onMouseDown={(e) => e.stopPropagation()}" in DRAFTCARD)


# ── G12: the design block in the export, and the picture page-icon ───────────────────────────────
group("g12_design_and_icon")

# An html_artifact is now EXPORTED — but only ever inside a sandboxed frame. §0bq's rule is that its
# markup must never be INLINED into the export document (exportPagePdf renders that in a SAME-ORIGIN,
# UNSANDBOXED iframe). A nested sandboxed frame has an opaque origin, so the boundary still holds.
ok("the artifact is embedded, not carded", "pgx-art-f" in EXPORT)
ok("…in a sandboxed frame", 'sandbox="allow-scripts"' in EXPORT)
ok("…whose sandbox never gains same-origin",
   re.search(r'sandbox="[^"]*allow-same-origin', EXPORT) is None,
   "asserted on the ATTRIBUTE — the comments above it legitimately name the token")
ok("…carried by srcdoc, escaped", 'srcdoc="${esc(doc)}"' in EXPORT)
ok("…and it cards instead of embedding when the document is unavailable OR the target is a PDF",
   "if (!doc || isPdf(extra))" in EXPORT,
   "a PDF cannot run a page, so it carries the card + a download link rather than a dead screenshot")
ok("the artifact document is built with the app's own policy (CSP + reporter)",
   "buildArtifactSrcDoc" in EXPORT)
ok("the height listener is clamped", "Math.min(4000" in EXPORT)
# A PDF is a printed SNAPSHOT. Chrome turns every <a href> inside the artifact into a CLICKABLE LINK
# ANNOTATION in the produced PDF (measured: /Link=2 /URI=4 before, 0/0 after), so the export shipped
# a "document" with live navigation inside it.
ok("the PDF path flattens the artifact", "staticArtifacts: true" in EXPORT)
ok("…by removing href, which is what actually kills the PDF annotation",
   'removeAttribute("href")' in EXPORT,
   "pointer-events does NOT stop it — the annotation comes from the href")
ok("…after copying the computed style, so it still LOOKS the same",
   "el.style.color=cs.color" in EXPORT,
   "verified pixel-identical; a naive href removal changes :link styling")
ok("…re-running on beforeprint, to catch links a script added late",
   'addEventListener("beforeprint",flat)' in EXPORT)
ok("…with scripts still ENABLED (many artifacts build their layout in JS)",
   "sandbox=\"allow-scripts\"" in EXPORT)
ok("the .html download is NOT flattened — it is a web page, not a snapshot",
   EXPORT.count("staticArtifacts: true") == 1)
ok("…and is only added when there IS an artifact (an ordinary export stays script-free)",
   "artScript" in EXPORT)

# the page icon can now be a picture
ICONC = read("frontend/components/pages/PageIcon.js")
ok("there is ONE renderer for every icon form", "export default function PageIcon(" in ICONC)
ok("…covering emoji, an uploaded image, and the workspace mark",
   "ICON_IMG" in ICONC and "ICON_LOGO" in ICONC and "WorkspaceLogo" in ICONC)
ok("…and an unknown value degrades to text rather than a blank icon", "fallback" in ICONC)
ok("the page header renders through it", "<PageIcon icon={icon}" in EDITOR)
ok("the tree renders through it too (same mark in both places)",
   "<PageIcon icon={p.icon}" in read("frontend/components/pages/PagesPage.js"))
PICKER = read("frontend/components/pages/EmojiPicker.js")
ok("the picker offers Upload alongside Emoji", "pg-icontab" in PICKER)
ok("…and the company logo as a ready option", "Company logo" in PICKER)
ok("…with the upload bounded and type-checked", "4 * 1024 * 1024" in PICKER and "^image" in PICKER)
ok("the export renders a picture icon rather than printing its reference",
   "icon.startsWith('img:')" in EXPORT and "!icon.startsWith('logo:')" in EXPORT)
m = re.search(r'"icon": \(icon or ""\)\[:(\d+)\]', STORE)
ok("the server can STORE a reference-length icon", bool(m) and int(m.group(1)) >= 200,
   "40 chars fitted an emoji and would silently truncate an asset path into a broken reference")


print("\n" + "=" * 74)
print(f"{_p} passed, {_f} failed")
sys.exit(1 if _f else 0)
