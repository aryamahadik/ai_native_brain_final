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
check("L meeting.css really does set the grid at ancestor specificity",
      ".mtg-overlay .mtg-grid {" in MEET and "display: grid" in MEET,
      "(this is what a bare .mtg-grid--speaker lost to)")
check("L every speaker rule is scoped to .mtg-overlay so it can win",
      ".mtg-overlay .mtg-grid--speaker{" in CAL
      and CAL.count(".mtg-overlay .mtg-grid--speaker") >= 4,
      "(a bare .mtg-grid--speaker is 0,1,0 and silently does nothing)")
check("L no UNSCOPED speaker selector is left behind",
      not re.search(r"^\.mtg-grid--speaker", CAL, re.M),
      "(one would look right and never apply)")
check("L the stage uses a 100% basis, which is what forces the filmstrip to wrap",
      "flex:1 1 100%" in CAL.replace(" ", "").replace("flex:11100%", "flex:1 1 100%")
      or "flex:1 1 100%" in CAL)
check("L the filmstrip is ordered AFTER the stage", "order:2" in CAL and "order:1" in CAL)
check("L the stage leaves exactly the filmstrip's height",
      "height:calc(100% - var(--mtg-strip-h" in CAL)
check("L a lone participant gets the whole room", ":only-child{ height:100%; }" in CAL)
check("L the identity art is scaled up on the stage",
      "--focus .mtg-tile-fallback{ font-size:clamp(" in CAL,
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
check("A auto follows the room: a shared screen takes the stage",
      "layout === 'auto' ? (firstScreen ? 'speaker' : 'grid')" in JS.replace("\n", " "))
check("A a pin overrides the mode", "pinned ? 'speaker'" in JS.replace("\n", " "))
check("A a pin cannot outlive its tile",
      "if (pinned && !tiles.some((t) => t.id === pinned)) setPinned(null);" in JS,
      "(a pinned person leaving would otherwise strand the room on an empty stage)")
check("A speaker needs a real focus AND someone to strip",
      "stageMode === 'speaker' && !!focusTile && tiles.length > 1" in JS)

print("\n" + "=" * 70)
print(f"{_p} passed, {len(_f)} failed")
for x in _f:
    print(f"  ✗ {x}")
sys.exit(1 if _f else 0)
