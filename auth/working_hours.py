"""auth.working_hours — a person's working days + hours.

WHY IT IS ON THE USER, NOT THE WORKSPACE. Working hours follow the PERSON: someone in two workspaces
does not work different hours in each. So this lives on the `users` row in the global `atmos_auth`
database, beside `title` and `bio`, and is stored as a JSON STRING — the same convention
`workspaces.role_permissions` uses for a JSON blob on an auth row.

THE SHAPE
    {"tz": "Asia/Kolkata",
     "days": {"1": [[540, 780], [840, 1080]], "2": [[540, 1080]]}}

  * key   = the JS `Date.getDay()` index as a STRING ("0" = Sunday … "6" = Saturday), matching
            `calUtils.WEEKDAYS` so the calendar can index it directly. JSON object keys are strings.
  * value = a LIST of [startMin, endMin) ranges, minutes from midnight ON THE OWNER'S OWN CLOCK.
            A list rather than one start/end is what lets a lunch break exist without inventing a
            second concept — and what makes "not working at all" simply an empty list.
  * a missing or empty day means NOT WORKING. There is no separate "enabled" flag to fall out of
    sync with the ranges.

MINUTES ARE ON THE OWNER'S CLOCK, WHICH IS WHY `tz` IS PART OF THE BLOB. The calendar renders in the
VIEWER's zone, so painting one person's raw minutes into another person's grid would be the same
"one string, three meanings" defect the event times had. The reader converts; see `calUtils.offHours`.
"""
import json

# 0 = Sunday … 6 = Saturday, matching Date.getDay().
_DAYS = ("0", "1", "2", "3", "4", "5", "6")
_MAX_RANGES_PER_DAY = 6          # a day split into more than six blocks is data entry gone wrong
_DAY_MINUTES = 24 * 60

# Mon-Fri, 09:00-17:00 — what someone gets before they have said otherwise. Deliberately a real
# schedule rather than "always available": an empty default would make every hour of every day count
# as working time, which is the behaviour this feature exists to stop.
DEFAULT = {"tz": "", "days": {str(d): [[540, 1020]] for d in (1, 2, 3, 4, 5)}}


def parse(raw):
    """A stored value (JSON string, dict, or None) -> dict or None. Never raises."""
    if not raw:
        return None
    if isinstance(raw, dict):
        return raw
    try:
        v = json.loads(raw)
        return v if isinstance(v, dict) else None
    except Exception:                                             # noqa: BLE001
        return None


def normalize(blob):
    """Clamp a caller-supplied blob into the stored shape, or None if it says nothing.

    EVERY WRITE GOES THROUGH THIS. The browser is not trusted to send well-formed ranges: an end
    before its start, a 25th hour, fifty fragments, or overlapping blocks would each break the
    complement maths the calendar and the suggester both run on. Overlaps are MERGED rather than
    rejected, because two adjacent blocks a user typed by hand are a legitimate way to express one.
    """
    if not isinstance(blob, dict):
        return None
    tz = str(blob.get("tz") or "").strip()[:64]
    src = blob.get("days") if isinstance(blob.get("days"), dict) else {}
    days = {}
    for d in _DAYS:
        raw = src.get(d) if isinstance(src.get(d), list) else []
        spans = []
        for r in raw[: _MAX_RANGES_PER_DAY * 2]:                  # read a few extra, keep the cap below
            if not isinstance(r, (list, tuple)) or len(r) != 2:
                continue
            try:
                a, b = int(r[0]), int(r[1])
            except Exception:                                     # noqa: BLE001
                continue
            a = max(0, min(_DAY_MINUTES, a))
            b = max(0, min(_DAY_MINUTES, b))
            if b <= a:
                continue                                          # a zero or inverted span is not a range
            spans.append([a, b])
        if not spans:
            continue                                              # an empty day is simply absent
        spans.sort()
        merged = [spans[0]]
        for a, b in spans[1:]:
            if a <= merged[-1][1]:                                # touching or overlapping -> one block
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        days[d] = merged[:_MAX_RANGES_PER_DAY]
    if not days and not tz:
        return None
    return {"tz": tz, "days": days}


def effective(blob):
    """The schedule to ACT on — the stored one, or the default when none was ever set.

    Callers never have to handle None, which is what keeps the calendar and the suggester agreeing:
    if one of them fell back to "always available" and the other to Mon-Fri, a slot could be offered
    in a band the grid had just hatched out."""
    b = blob if isinstance(blob, dict) and blob.get("days") else None
    return b or DEFAULT


def is_default(blob):
    """True when the user has not set anything of their own (so the UI can say so)."""
    return not (isinstance(blob, dict) and blob.get("days"))
