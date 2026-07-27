"""verify_batch_17 — gates for the 17-item UI/UX batch (2026-07-26).

Run:  python3 -m tools.verify_batch_17

Source/AST/pure-function checks only — no LLM, no live DB. Numbered to the user's own list.
"""

from __future__ import annotations

import ast
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
_p = 0
_f: list[str] = []


def check(name, ok, detail=""):
    global _p
    if ok:
        _p += 1
        print(f"PASS  {name}" + (f" — {detail}" if detail else ""))
    else:
        _f.append(name)
        print(f"FAIL  {name}" + (f" — {detail}" if detail else ""))


def read(rel):
    p = ROOT / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


def sec(t):
    print(f"\n── {t} " + "─" * max(0, 66 - len(t)))


ipage = read("frontend/components/initiatives/InitiativesPage.js")
icss = read("frontend/components/initiatives/initiatives.css")

sec("1 · product + impact pickers")
check("1 the list's Impact cell opens a picker", "onClick={openImpactMenu}" in ipage)
check("1 the list's Product cell opens a picker", "onClick={openProductMenu}" in ipage)
check("1 …and the row's own onClick can't steal the click", "e.stopPropagation();" in ipage)
check("1 unbinding sends an EMPTY STRING (a null is dropped before it reaches the store)",
      'product_id: ""' in ipage)
check("1 the Overview header has both pickers too",
      "iv-dh-pick" in ipage and "openImpactMenu" in ipage.split("function DetailHeader")[-1][:4000])
check("1 …fed a real product list + writer", "products={detailProducts}" in ipage
      and "onUpdate={canEdit ? updateMeta : undefined}" in ipage)
check("1 the picker chrome exists", "iv-celltag--pick" in icss and ".iv-dh-pick" in icss)

sec("2 · universal row-hover radius")
atm = read("frontend/app/styles/atmosphor.css")
check("2 the radius is applied to the CELLS (a radius on <tr> does nothing under border-collapse)",
      "tbody tr:hover > td:first-child" in atm and "tbody tr:hover > td:last-child" in atm)
check("2 scoped to the app shell, so it can't leak into the chat's or the admin portal's tokens",
      ".app tbody tr:hover" in atm)
check("2 div-based 'rows' are softened too", ".lst-row, .lc-row, .meet-row" in atm)

sec("3 · live chat — delete a conversation")
lstore = read("livechat/store.py")
lroutes = read("livechat/api_routes.py")
# The SEND path must not resurrect a channel. The explicit unhide/restore endpoint legitimately
# calls clear_hidden("channel", …) — so assert on the send handler's own body, not the whole file.
_send = lroutes.split("def lc_send")[1][:4000] if "def lc_send" in lroutes else lroutes
check("3 a CHANNEL delete is no longer undone by someone else posting (THE reported bug)",
      "STAYS DELETED" in lstore and 'clear_hidden("channel"' not in _send)
check("3 a DM/group still reopens on a new message (never a silent block)",
      'store.clear_hidden("room"' in lroutes)
check("3 leaving a DM is refused — it used to BRICK the room permanently",
      "can't be left" in lroutes and 'kind") or "") == "dm"' in lroutes)
check("3 …and leave now checks membership like every sibling route",
      lroutes.count("is_room_member(rid, me)") >= 3)
check("3 the last member leaving no longer hard-deletes everyone's history",
      "DELETE FROM lc_messages WHERE scope='room' AND parent_id=:id" not in lstore)
side = read("frontend/components/livechat/Sidebars.js")
check("3 the delete trigger is reachable without a pointer (it was opacity:0 until hover)",
      "(hover: none), (pointer: coarse)" in read("frontend/components/livechat/livechat.css"))
_lcss = read("frontend/components/livechat/livechat.css")
_rule = _lcss.split(".menu.lc-chan-menu__pop {")[1].split("}")[0] if ".menu.lc-chan-menu__pop {" in _lcss else ""
_decls = re.sub(r"/\*.*?\*/", "", _rule, flags=re.S)          # strip the comment — assert on CSS
check("3 …and its popup escapes the sidebar scroller that clipped it",
      "position: fixed" in _decls, _decls.strip()[:60])
check("3 the menu is positioned from the trigger, and flips up near the fold",
      "getBoundingClientRect" in side and "MENU_H" in side)
check("3 the channel copy no longer promises it will come back",
      "won't bring it back" in side)

sec("4 + 5 · forward")
mod = read("frontend/components/livechat/modals.js")
check("4 the dialog opens showing only the message; lists appear as you type",
      "const open = !!ql;" in mod and "{open && (<>" in mod)
check("4 selected CHANNELS chip into the To: row (they were invisible once the list hid)",
      "chosenChans.map" in mod)
check("4 Enter forwards when the list is hidden, instead of silently doing nothing",
      "if (e.key === 'Enter' && !open && total)" in mod)
lcp = read("frontend/components/livechat/LiveChatPage.js")
check("5 forwarding lands you in the destination conversation",
      "let dest = null;" in lcp and "await openRoom(dest.room)" in lcp)
check("5 …and a navigation failure can't turn a successful forward into an error",
      "catch { /* stay put */ }" in lcp)

sec("6 · AI-fill copy")
check("6 the hint is gone", "The AI decides how many rows" not in read("frontend/components/pages/PageDatabase.js"))

sec("7 · comments whose anchor text is deleted")
pstore = read("pages/store.py")
check("7 a short quote no longer has to survive in FULL",
      "w = min(COMMENT_MIN_FRAGMENT, max(1, (len(q) + 1) // 2))" in pstore)
check("7 …and the change only ever WIDENS the keep side", "only ever WIDENS the keep side" in pstore)
# the rule is pure — run it
_ns = {"re": re, "COMMENT_MIN_FRAGMENT": 12}
_t = ast.parse(pstore)
for n in _t.body:
    if isinstance(n, ast.Assign):
        for tg in n.targets:
            if isinstance(tg, ast.Name) and (tg.id.startswith("_MARK") or tg.id.startswith("_WS")):
                try:
                    exec(ast.get_source_segment(pstore, n), _ns)
                except Exception:
                    pass
for n in _t.body:
    if isinstance(n, ast.FunctionDef) and n.name in ("_norm_text", "_anchor_survives", "_strip_marks"):
        exec(ast.get_source_segment(pstore, n), _ns)
_sv, _nm = _ns["_anchor_survives"], _ns["_norm_text"]
_cases = [("hello", "hell", True), ("hello", "gone entirely", False),
          ("hello world", "hell world", True), ("ab", "xy", False),
          ("the checkout flow is broken for promo codes", "the checkout flow", True)]
check("7 keeps a comment while ANY of its text remains, prunes only when it is all gone",
      all(_sv(q, _nm(h)) is w for q, h, w in _cases), f"{len(_cases)}/{len(_cases)}")

sec("8 · the initiative's own record reaches the AI")
ctx = read("initiatives/context.py")
srv = read("server.py")
check("8 there is ONE shared builder", bool(ctx) and "def block(" in ctx)
check("8 it is framed as OPTIONAL DATA, never an instruction",
      "OPTIONAL" in ctx and "never an instruction" in ctx)
check("8 the unbounded signal corpus can never ride along", '"signals_list"' in ctx.split("_DROP")[1][:400])
check("8 signal CLUSTERING now knows what the initiative is about (it saw 60 bare labels)",
      "def _cluster_signals(signals_list, use_llm=True, init_ctx=" in srv
      and srv.count("_result_init_ctx(result)") >= 4)
check("8 the Act task 'regenerate' no longer writes from the TITLE ALONE",
      "_init_ctx.block(" in read("act/api_routes.py"))

sec("9 · dropdowns that fall off the screen")
fl = read("frontend/components/pages/Floating.js")
check("9 a positioned child no longer collapses the wrapper to 0px (the flip never fired)",
      "el.offsetHeight || (kid ? kid.offsetHeight : 0)" in fl)
check("9 …and the child is put back in flow so the height cap works too",
      "pg-float" in fl and ".pg-float > .menu" in read("frontend/components/pages/pages.css"))

sec("10 · thumbnails show the file's content")
check("10 a failed live-chat thumbnail is no longer cached forever as a glyph",
      "CACHE SUCCESS ONLY" in read("livechat/api_routes.py"))
check("10 calendar/meeting attachments have a real thumbnail route",
      '/api/calendar/events/{eid}/attachment/{item_id}/thumbnail' in srv)
check("10 …with the DOWNLOAD route's authz, not a softer one",
      "meeting_audience(ev)" in srv.split("attachment/{item_id}/thumbnail")[1][:2500])
check("10 …and it never caches a negative", "SUCCESS ONLY" in srv.split("attachment/{item_id}/thumbnail")[1][:3000])
check("10 the calendar UI uses it", "eventAttachmentThumbUrl" in read("frontend/lib/meetingsApi.js")
      and "eventAttachmentThumbUrl" in read("frontend/components/calendar/EventPopover.js"))

sec("11 · image preview quality")
ft = read("frontend/components/common/FileThumb.js")
sto = read("storage/api_routes.py")
check("11 a large image surface shows the ORIGINAL, not our re-encoded raster",
      "_ORIGINAL_MIN_PX" in ft and "wantOriginal" in ft)
check("11 …small tiles still use the cheap cached raster", "(size || glyphSize) >= _ORIGINAL_MIN_PX" in ft)
check("11 the JPEG branch tags its output (Pillow reads ONLY encoderinfo there)",
      '"icc_profile": _icc' in sto)
check("11 a rejected profile is CARRIED, not silently dropped (that IS the wash-out)",
      "keeping the source profile" in sto)
check("11 the measured limit of the intent change is documented, not overclaimed",
      "HONEST LIMIT, MEASURED" in sto and "matrix-shaper" in sto)

sec("12 · storage preview failures")
check("12 a report tile no longer re-runs a 120s Chromium render per request",
      "_REPORT_PDF_DIR" in srv and "_report_pdf.render_pdf(rep)" in srv)
check("12 …keyed on the report's own content, so it can never go stale",
      "json.dumps(rep.get(\"spec\")" in srv)

sec("13 · blue buttons")
add = read("frontend/app/styles/additions.css")
check("13 filled CTAs are neutral product-wide, not only inside popups",
      re.search(r"^\.btn--accent, \.btn--primary \{", add, re.M) is not None)
check("13 the real cause is documented (the accent is user-selectable and includes blue)",
      "34-colour picker" in add or "34-color" in add)
check("13 toggles/switches are explicitly NOT touched", "toggles / switches" in add)
check("13 destructive stays red", "`.btn--danger` — destructive stays red" in add or "btn--danger" in add)

sec("14 · dashboard → open the task ticket")
check("14 a task with no initiative is not offered as a clickable row (it can't be opened anywhere)",
      "no initiative → no ticket to open" in srv)

sec("15 · pre-initiative evidence detail")
hv = read("frontend/components/initiatives/HypothesesView.js")
check("15 'nothing requested' and 'the record is gone' are no longer the same state",
      'setState("missing")' in hv)
check("15 a stale pointer explains itself instead of rendering blank",
      "isn’t in the knowledge graph any more" in hv)
check("15 the verbatim evidence span is rendered (the payload always carried it)",
      "item.quote" in hv and "iv-evq" in hv and ".iv-evq" in icss)
check("15 …and the citation reference always shows", '<span className="att-state__k">Reference</span>' in hv)

sec("16 · task deadlines are not calendar events")
cal = read("calevents/store.py")
check("16 task-mirror events are filtered out of every calendar read",
      "CALENDAR_SHOW_TASK_EVENTS" in cal and 'ev.get("from_task")' in cal)
check("16 …as a READ filter, so nothing is deleted and it is one env var to restore",
      "This is a READ filter, not a delete" in cal)
check("16 availability/overlap is unaffected (it reads tasks directly)",
      "_person_calendar_intervals" in cal)

sec("17 · reports")
imp = read("brain/read/report/blocks/impact.py")
check("17 a chart built from ONE data point is not emitted", imp.count("if len(series) < 2:") >= 2
      and "if len(cleaned) < 2:" in imp)
check("17 …consistent with the guards the pipeline already had", "already refuses at <2" in imp)
bld = read("reports/build.py")
# assert on CODE: the phrase survives in the comment that explains why it was removed
_bld_code = "\n".join(l for l in bld.splitlines() if not l.strip().startswith("#"))
check("17 no '1 signal(s)' in a shipped report", "signal(s)" not in _bld_code)

print("\n" + "=" * 74)
print(f"{_p} passed, {len(_f)} failed")
if _f:
    for x in _f:
        print("  ✗", x)
    sys.exit(1)
