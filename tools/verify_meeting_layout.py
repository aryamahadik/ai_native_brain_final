"""Gates for the meeting layout — Zoom/Meet shape, and the CSS specificity trap behind it.

Run: python3 -m tools.verify_meeting_layout      (pure text checks; no browser, no server)

THE BUG THIS EXISTS FOR. `meeting.css` sets `.mtg-overlay .mtg-grid{display:grid}` at specificity
(0,2,0). The speaker layout was written as a bare `.mtg-grid--speaker{display:flex}` at (0,1,0) — so
it LOST. The container stayed a CSS grid, `order` and `flex-basis` on the children were inert, and
speaker mode never rendered no matter what the layout picker or a pin said: the room just stayed an
equal two-column grid with one oddly tall cell. Nothing errored, nothing logged, and the JS was
correct throughout — which is exactly why it needs a gate rather than a code review.
"""
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CAL = (REPO / "frontend/components/calendar/calendar.css").read_text(encoding="utf-8")
MEET = (REPO / "frontend/components/calendar/meeting.css").read_text(encoding="utf-8")
JS = (REPO / "frontend/components/calendar/MeetingRoom.js").read_text(encoding="utf-8")

_p, _f = 0, []


def check(label, cond, extra=""):
    global _p
    if cond:
        _p += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _f.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))


def sect(t):
    print(f"\n── {t} " + "─" * max(0, 62 - len(t)))


sect("L  speaker mode must actually win the cascade")

# WHAT ACTUALLY DECIDES THIS. Both sheets declare the container at the SAME specificity (0,2,0):
#     .mtg-overlay .mtg-grid          { display:grid }
#     .mtg-overlay .mtg-grid--speaker { display:flex }
# Equal specificity is settled by SOURCE ORDER, and MeetingRoom.js imports calendar.css and THEN
# meeting.css. So scoping the speaker rules to `.mtg-overlay` is necessary but NOT sufficient — put
# them in calendar.css and the later sheet still wins and speaker mode still never renders. The rule
# that has to hold is ORDER, not file, so that is what this asserts.
_JS_ORDER = JS.index("import './calendar.css'"), JS.index("import './meeting.css'")
check("L meeting.css is imported AFTER calendar.css", _JS_ORDER[0] < _JS_ORDER[1],
      "(this is what makes source order decide)")
check("L the grid container is declared at ancestor specificity",
      ".mtg-overlay .mtg-grid {" in MEET)
_speak_in_meet = ".mtg-overlay .mtg-grid--speaker" in MEET
check("L the speaker rules live in the LATER sheet", _speak_in_meet,
      "(equal specificity + earlier sheet = silently no effect)")
check("L …and come AFTER the grid rule inside it",
      _speak_in_meet
      and MEET.index(".mtg-overlay .mtg-grid {") < MEET.index(".mtg-overlay .mtg-grid--speaker"))
check("L every speaker rule carries the .mtg-overlay ancestor",
      not re.search(r"^\.mtg-grid--speaker", MEET, re.M)
      and not re.search(r"^\.mtg-grid--speaker", CAL, re.M),
      "(a bare .mtg-grid--speaker is 0,1,0 and loses outright)")
check("L calendar.css no longer declares a competing speaker layout",
      ".mtg-overlay .mtg-grid--speaker{" not in CAL.replace(" ", ""),
      "(two sheets fighting over one container is the bug itself)")

# The BASIS is the invariant — 100% is what forces the wrap that creates the strip row. Whether it
# grows or shrinks is a tuning choice (0 0 is tighter than 1 1), so do not pin it.
check("L the stage uses a 100% basis, which is what forces the filmstrip to wrap",
      re.search(r"flex:\s*\d\s+\d\s+100%", MEET) is not None)
check("L the stage yields room for EVERY filmstrip row, not just one",
      "--mtg-strip-rows" in MEET, "(a large call must not clip the people at the end of the strip)")
check("L the filmstrip is ordered AFTER the stage",
      "order: 2" in MEET and "order: 1" in MEET)
check("L the stage leaves exactly the filmstrip's height",
      "--mtg-strip-h" in MEET and "calc(100%" in MEET)
check("L a lone participant gets the whole room", ":only-child { height: 100%; }" in MEET)
check("L the identity art is scaled up on the stage",
      "--focus .mtg-tile-fallback { font-size: clamp(" in MEET,
      "(a grid-cell-sized avatar reads as a speck on a full stage)")


sect("D  the DOM must not change between layouts")
check("D one container, switched by a modifier class",
      "mtg-grid${showSpeaker ? ' mtg-grid--speaker' : ''}" in JS,
      "(adaptiveStream pauses a track whose element goes away, and a detached tile never re-attaches)")
check("D the minimise rule still targets the first child of that container",
      ".mtg-overlay--min .mtg-grid > *:not(:first-child)" in MEET)

sect("B  the control bar must not read as touching buttons")
# Only rules that DECLARE a gap are asserted — a media-query rule that tweaks alignment inherits
# the gap and must not be forced to restate it.
_bars = [b for b in re.findall(r"\.mtg-ctlbar\{([^}]*)\}", CAL) if "gap:" in b]
check("B every .mtg-ctlbar gap declares BOTH axes",
      bool(_bars) and all(len(b.split("gap:")[1].split(";")[0].split()) >= 2 for b in _bars),
      f"({len(_bars)} rules declare a gap; a single value leaves the wrapped row touching)")
check("B the groups space their own buttons", ".mtg-ctlbar > *{" in CAL and "gap:10px 14px" in CAL)

sect("A  the layout model itself")
check("A three explicit modes plus auto", "'auto'" in JS and "'grid'" in JS and "'speaker'" in JS)
check("A a shared screen ALWAYS takes the stage, ahead of every other rule",
      re.search(r"stageMode\s*=\s*firstScreen\s*\?\s*'speaker'", JS) is not None)
# Name-agnostic on purpose. The tile collection has already been renamed once (tiles -> shownTiles,
# to exclude service participants), and pinning the identifier made a correct refactor read as a
# broken layout. Assert the SHAPE: auto branches on a participant-count threshold.
check("A auto otherwise follows the room size",
      "layout === 'auto' ?" in JS
      and re.search(r"layout === 'auto' \? \(\w+\.length > \d", JS) is not None)
check("A a pin overrides the mode", "pinned ? 'speaker'" in JS.replace("\n", " "))
check("A a pin cannot outlive its tile",
      "if (pinned && !tiles.some((t) => t.id === pinned)) setPinned(null);" in JS,
      "(a pinned person leaving would otherwise strand the room on an empty stage)")
check("A speaker needs a real focus AND someone to strip",
      re.search(r"stageMode === 'speaker' && !!focusTile && \w+\.length > 1", JS) is not None)

print("\n" + "=" * 70)
print(f"{_p} passed, {len(_f)} failed")
for x in _f:
    print(f"  ✗ {x}")
sys.exit(1 if _f else 0)
