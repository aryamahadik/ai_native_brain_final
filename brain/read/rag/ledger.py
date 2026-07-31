"""The write path: a bi-temporal fact ledger built at ingest.

WHY THIS EXISTS. Query-time work took BEAM-1M evidence recall from 42.5% to 66.8% and judged from
40.4% to 52.1%, and then stopped paying. The remaining failures are not retrieval failures:

    knowledge_update    87.6% recall -> 37.5% judged
    temporal_reasoning  84.7% -> 41.7%
    contradiction       88.1% -> 62.5%

In every one of those the evidence is already in the prompt and the model still answers wrong. We
kept trying to make it reason better over raw turns. Every system above us on BEAM — mem0 64.1,
Hindsight 73.9, Exabase 75.0 — does not do that. They RESOLVE these questions at write time and
retrieve an answer that is already correct.

That is the whole idea here. Supersession, contradiction and date arithmetic are not reasoning
problems, they are BOOKKEEPING problems, and bookkeeping belongs in code:

  · "what is the value now" is a lookup once each fact carries valid_from/valid_to. The model
    never sees the stale value, so it cannot pick it.
  · "how many days between X and Y" is subtraction once both dates are normalised. Python does
    not make arithmetic errors; a language model measurably does.
  · "have I ever" is a polarity check across a slot, decided when the facts were written.
  · "list every time X happened" is a ledger SCAN. This is the one that matters most — the
    event_ordering gold sets average 23 ids out of ~2500 turns, and no top-k retriever gets
    whole-set recall on that. A scan gets all of it or none, and a scan is cheap.

The ledger NEVER replaces the raw turns. Extraction misses things, and a system that can only
answer from what it extracted inherits every extraction bug as an unanswerable question. Facts are
an additional, pre-resolved index that rides alongside the text with provenance back into it.

COST. One extraction call per window of turns: ~2500 turns / 40 = ~62 calls for a 1M-token
conversation, cached on content hash. That is the budget the frontier systems spend and it is the
price of the four cells above.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from collections import defaultdict

WINDOW_TURNS = int(os.environ.get("RAG_LEDGER_WINDOW", "40"))
MAX_CALLS = int(os.environ.get("RAG_LEDGER_MAX_CALLS", "200"))
EXTRACT_TIMEOUT = float(os.environ.get("RAG_LEDGER_TIMEOUT", "90"))
EXTRACT_MAX_TOKENS = int(os.environ.get("RAG_LEDGER_MAX_TOKENS", "2600"))
CACHE_DIR = os.path.expanduser(os.environ.get("RAG_LEDGER_CACHE", "~/.cache/atmos_kg/ledger"))
ENABLED = os.environ.get("RAG_LEDGER", "1") not in ("0", "", "false", "no")

_MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}

_DATE_MD = re.compile(
    r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?"
    r"(?:,?\s*(\d{4}))?", re.I)
_DATE_DM = re.compile(
    r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*"
    r"(?:,?\s*(\d{4}))?", re.I)
_DATE_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DUR = re.compile(
    r"\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|days?|weeks?|months?|seconds?|secs?|s)\b",
    re.I)
_NUM = re.compile(r"[-+]?\d+(?:[.,]\d+)?")

_UNIT_MIN = {"second": 1 / 60, "sec": 1 / 60, "s": 1 / 60, "minute": 1, "min": 1, "m": 1,
             "hour": 60, "hr": 60, "h": 60, "day": 1440, "week": 10080, "month": 43200}


def _ordinal_date(y, mo, d):
    """Days since a fixed epoch. Proleptic-Gregorian day number, so subtraction gives real days.

    Written out rather than using `datetime` because the extractor emits partial dates ("March 28"
    with no year) constantly, and datetime refuses those. A day number lets an interval be computed
    from two partial dates under one assumed year, which is exactly the BEAM case.
    """
    y, mo, d = int(y), int(mo), int(d)
    if mo <= 2:
        y -= 1
        mo += 12
    return int(365.25 * y) - int(y / 100) + int(y / 400) + int(30.6001 * (mo + 1)) + d


def parse_date(text, default_year=2026):
    """-> (day_number, iso_string) or None. Accepts partial dates."""
    t = str(text or "")
    m = _DATE_ISO.search(t)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        return _ordinal_date(y, mo, d), f"{y:04d}-{mo:02d}-{d:02d}"
    m = _DATE_MD.search(t)
    if m:
        mo = _MONTHS[m.group(1)[:3].lower()]
        d = int(m.group(2))
        y = int(m.group(3)) if m.group(3) else default_year
        return _ordinal_date(y, mo, d), f"{y:04d}-{mo:02d}-{d:02d}"
    m = _DATE_DM.search(t)
    if m:
        d = int(m.group(1))
        mo = _MONTHS[m.group(2)[:3].lower()]
        y = int(m.group(3)) if m.group(3) else default_year
        return _ordinal_date(y, mo, d), f"{y:04d}-{mo:02d}-{d:02d}"
    return None


def parse_duration(text):
    """-> total minutes, summing every unit mentioned ('2 hours 45 minutes' -> 165.0)."""
    total, seen = 0.0, False
    for num, unit in _DUR.findall(str(text or "")):
        u = unit.lower().rstrip("s")
        if u in _UNIT_MIN:
            total += float(num) * _UNIT_MIN[u]
            seen = True
    return total if seen else None


def normalize_value(value):
    """-> (kind, comparable, display). Kind is one of date/duration/number/text.

    The comparable form is what supersession and arithmetic run on. Comparing raw strings would
    call "3 hours" and "3 hrs" a change and "March 28" and "28 March" two different dates.
    """
    v = str(value or "").strip()
    if not v:
        return "text", "", ""
    d = parse_date(v)
    if d:
        return "date", d[0], d[1]
    mins = parse_duration(v)
    if mins is not None:
        return "duration", round(mins, 3), v
    if _NUM.fullmatch(v.replace(",", "").strip()):
        try:
            return "number", float(v.replace(",", "")), v
        except ValueError:
            pass
    return "text", " ".join(v.casefold().split()), v


# NOT EVERY ATTRIBUTE SUPERSEDES, and treating them alike is a correctness bug rather than a
# tuning choice. A slot holds one of three kinds of thing:
#
#   FUNCTIONAL  single-valued. A new value REPLACES the old one — a schedule, a version, a
#               duration, an employer, a budget. This is the only kind supersession applies to.
#   SET         multi-valued. Values ACCUMULATE. "I like cricket" then "I like chess" is two
#               preferences, not a correction; closing the first would delete a true fact and is
#               exactly how a memory system starts forgetting things the user still means.
#   EVENT       occurrences. Every one is real and they never replace each other — this is the
#               substrate that answers "list every time X happened, in order", so superseding
#               here would destroy the one cell a ledger is supposed to make easy.
#
# Inferred from the attribute string rather than trusted from the extractor: the classification
# is nearly mechanical, and a deterministic rule cannot drift between windows the way a per-call
# LLM judgement does. The extractor's own guess is accepted only when the string is unfamiliar.
_SET_WORDS = re.compile(
    r"\b(prefer|preference|like|likes|dislike|favou?rite|interest|hobby|hobbies|allerg|avoid|"
    r"own|owns|use|uses|skill|speaks|language|member|follow|reads|watch|enjoy|want|goal|"
    r"ingredient|topic|tool|equipment|recipe|dish|cuisine)\w*", re.I)
_EVENT_WORDS = re.compile(
    r"\b(attend|visit|went|bought|purchase|shipped|deploy|met|meeting|ran|cook|made|ordered|"
    r"travel|trip|event|session|occurr|happened|call|class|party|potluck|brunch|dinner|lunch)\w*",
    re.I)
_FUNCTIONAL_WORDS = re.compile(
    r"\b(date|time|duration|schedule|deadline|budget|cost|price|salary|version|status|state|"
    r"address|location|city|employer|company|job|title|role|team|manager|phone|email|name|"
    r"target|quota|limit|rate|count|total|current|plan|tier)\w*", re.I)


def predicate_kind(attribute, hint=""):
    """-> 'functional' | 'set' | 'event'. Only 'functional' supersedes."""
    h = str(hint or "").strip().lower()
    a = str(attribute or "")
    # A functional word wins over a set/event word: "favourite restaurant ADDRESS" is a value
    # that can change, even though "favourite" is set-language.
    if _FUNCTIONAL_WORDS.search(a):
        return "functional"
    if _SET_WORDS.search(a):
        return "set"
    if _EVENT_WORDS.search(a):
        return "event"
    if h in ("functional", "set", "event"):
        return h
    return "functional"


def slot_key(subject, attribute):
    """What makes two facts 'about the same thing'. Deliberately coarse.

    Two statements only supersede one another if they fill the SAME slot, so this key decides
    the entire behaviour of the ledger. Coarse is the safer error: merging two related attributes
    produces a visible conflict a human can read, while splitting one attribute into two slots
    silently hides a supersession, which is the failure we are here to remove.
    """
    s = " ".join(str(subject or "user").casefold().split())
    a = " ".join(str(attribute or "").casefold().split())
    a = re.sub(r"^(the|my|our|their|his|her|its)\s+", "", a)
    a = re.sub(r"\s+(is|are|was|were|of|for)$", "", a)
    return f"{s}|{a}"


class Fact:
    __slots__ = ("fid", "subject", "attribute", "value", "kind", "cmp", "display",
                 "polarity", "ordinal", "session", "when", "when_day", "valid_to",
                 "superseded_by", "conflicts", "text", "pkind")

    def __init__(self, subject, attribute, value, ordinal, session=None, polarity="asserted",
                 when=None, text="", pkind=""):
        self.subject = str(subject or "user")
        self.attribute = str(attribute or "")
        self.value = str(value or "")
        self.kind, self.cmp, self.display = normalize_value(self.value)
        self.pkind = predicate_kind(self.attribute, pkind)
        self.polarity = "negated" if str(polarity).startswith("neg") else "asserted"
        self.ordinal = int(ordinal)
        self.session = session
        wd = parse_date(when or "") or parse_date(self.value or "")
        self.when, self.when_day = (wd[1], wd[0]) if wd else (None, None)
        self.valid_to = None            # ordinal at which a later fact replaced this one
        self.superseded_by = None
        self.conflicts: list[str] = []
        self.text = str(text or "")
        self.fid = hashlib.sha1(
            f"{self.slot()}|{self.cmp}|{self.ordinal}".encode()).hexdigest()[:12]

    def slot(self):
        return slot_key(self.subject, self.attribute)

    def current(self):
        return self.valid_to is None and self.polarity == "asserted"

    def render(self):
        bits = [f"{self.attribute}: {self.display or self.value}"]
        if self.polarity == "negated":
            bits[0] = f"NOT {bits[0]}"
        if self.when:
            bits.append(f"date {self.when}")
        tail = ""
        if self.pkind in ("set", "event"):
            tail = f"  [{self.pkind.upper()} — accumulates, does not replace]"
            return f"#{self.ordinal} {' · '.join(bits)}{tail}"
        if self.valid_to is not None:
            tail = f"  [SUPERSEDED at #{self.valid_to}]"
        elif self.polarity == "asserted":
            tail = "  [CURRENT]"
        return f"#{self.ordinal} {' · '.join(bits)}{tail}"

    def to_json(self):
        return {"fid": self.fid, "subject": self.subject, "attribute": self.attribute,
                "value": self.value, "kind": self.kind, "polarity": self.polarity,
                "ordinal": self.ordinal, "session": self.session, "when": self.when,
                "valid_to": self.valid_to, "superseded_by": self.superseded_by,
                "conflicts": self.conflicts, "pkind": self.pkind}


_EXTRACT_SYS = """You read a slice of a conversation and record the FACTS it states, so they can
be looked up later without re-reading the conversation.

Output JSON only: {"facts": [{"turn": <int>, "subject": "...", "attribute": "...",
"value": "...", "polarity": "asserted"|"negated", "when": "...", "kind": "functional"|"set"|"event"}]}

  turn       the #N of the turn the fact comes from. Required and must be one shown.
  subject    who or what it is about. Use "user" for the person speaking, else name the thing.
  attribute  the PROPERTY, as a short stable noun phrase — "meal prep duration", "cooking class
             date", "weekly grocery budget", "database". Use the SAME wording every time you
             record the same property, because two records of one property are only recognised as
             the same fact when the attribute matches.
  value      the value as stated: a date, a duration, an amount, a name, a status.
  polarity   "negated" when the turn says it is NOT so ("I've never cooked for my family").
  when       any date the fact refers to, if one is stated. Otherwise "".
  kind       "functional" if the property has ONE value at a time and a new value replaces the
             old (a schedule, a version, a budget, an address); "set" if values accumulate (a
             preference, a skill, something they own); "event" if it is an occurrence that
             happened once (a trip, a purchase, a class they attended).

Record only what the turn actually says. Do not infer, do not carry a value over from another
turn, and do not record the assistant's suggestions, advice or options as facts — only what is
asserted as true about the user or their world. If a turn states nothing factual, skip it.
Prefer few precise facts over many vague ones."""


def _cache_path(sig):
    os.makedirs(CACHE_DIR, exist_ok=True)
    return os.path.join(CACHE_DIR, f"{sig}.json")


def _extract_window(units, seed=7):
    """One LLM call over a window of units -> list of raw fact dicts. Cached on content."""
    body = "\n".join(f"#{u.ordinal} {u.speaker or 'user'}: {u.text[:900]}" for u in units)
    sig = hashlib.sha1(body.encode("utf-8", "ignore")).hexdigest()[:20]
    p = _cache_path(sig)
    if os.path.exists(p):
        try:
            return json.load(open(p))
        except Exception:
            pass
    try:
        from ... import llm_core
        raw = llm_core.call_llm_with_fallback(
            [{"role": "system", "content": _EXTRACT_SYS},
             {"role": "user", "content": f"CONVERSATION SLICE:\n{body}\n\nJSON:"}],
            max_tokens=EXTRACT_MAX_TOKENS, timeout=EXTRACT_TIMEOUT, temperature=0.0,
            seed=seed, reasoning_effort="none", json_mode=True) or ""
    except Exception:
        return []
    facts = []
    try:
        s = raw.strip()
        if s.startswith("```"):
            s = re.sub(r"^```[a-z]*\s*|\s*```$", "", s)
        i, j = s.find("{"), s.rfind("}")
        obj = json.loads(s[i:j + 1] if 0 <= i < j else s)
        facts = obj.get("facts") or []
    except Exception:
        facts = []
    try:
        json.dump(facts, open(p, "w"))
    except Exception:
        pass
    return facts


class Ledger:
    """Facts, keyed by slot, with supersession and conflict resolved at build time."""

    def __init__(self):
        self.facts: list[Fact] = []
        self.slots: dict[str, list[Fact]] = defaultdict(list)
        self.calls = 0

    # ------------------------------------------------------------- build

    def build(self, corpus, window=None, max_calls=None, seed=7):
        window = int(window or WINDOW_TURNS)
        max_calls = int(max_calls or MAX_CALLS)
        units = [u for u in corpus.units if (u.text or "").strip()]
        for i in range(0, len(units), window):
            if self.calls >= max_calls:
                break
            batch = units[i:i + window]
            self.calls += 1
            by_ord = {u.ordinal: u for u in batch}
            for r in _extract_window(batch, seed=seed):
                try:
                    o = int(r.get("turn"))
                except (TypeError, ValueError):
                    continue
                u = by_ord.get(o)
                if u is None or not str(r.get("attribute") or "").strip():
                    continue
                self.add(Fact(r.get("subject"), r.get("attribute"), r.get("value"),
                              o, session=u.block, polarity=r.get("polarity"),
                              when=r.get("when"), text=u.text[:300],
                              pkind=r.get("kind") or ""))
        self.resolve()
        return self

    def add(self, fact):
        self.facts.append(fact)
        self.slots[fact.slot()].append(fact)
        return fact

    def resolve(self):
        """Close out superseded facts and mark conflicts. Pure bookkeeping, no model.

        SUPERSESSION: within a slot, ordered by turn, a later ASSERTED fact whose comparable value
        differs closes the earlier one. Equal values are a restatement, not a change — and that
        distinction is the whole reason values are normalised first, or "3 hours" and "3 hrs"
        would read as an update.

        CONFLICT: an assertion and a negation in the same slot. Unlike supersession this is NOT
        resolved by recency — "I've never cooked" followed by "I cook for five" is a contradiction
        to report, not an update to apply. Deciding which of those it is by guessing is exactly
        what we are trying to stop the model doing, so the ledger records both and says so.
        """
        for _, fs in self.slots.items():
            fs.sort(key=lambda f: f.ordinal)
            asserted = [f for f in fs if f.polarity == "asserted"]
            # Close each fact against the first LATER fact that actually differs — not against
            # its immediate neighbour. Comparing adjacent pairs leaves the head of a restatement
            # run open forever: "3 hours" (#10), "3 hrs" (#20), "2h45" (#300) closed #20 and left
            # #10 marked CURRENT, so the pack asserted two current values for one slot and the
            # stale one came first. Caught by the ledger's own smoke test; it would have been
            # invisible in an aggregate score.
            functional = all(f.pkind == "functional" for f in asserted) if asserted else False
            if functional:
                for i, a in enumerate(asserted):
                    nxt = next((b for b in asserted[i + 1:] if b.cmp != a.cmp), None)
                    if nxt is not None:
                        a.valid_to = nxt.ordinal
                        a.superseded_by = nxt.fid
            neg = [f for f in fs if f.polarity == "negated"]
            if neg and asserted:
                for f in fs:
                    f.conflicts = [g.fid for g in (asserted if f.polarity == "negated" else neg)][:3]

    # -------------------------------------------------------------- read

    def current(self, slot):
        return next((f for f in reversed(self.slots.get(slot, [])) if f.current()), None)

    def find(self, terms, limit=60):
        """Facts whose attribute/value/subject mentions any term. The enumeration primitive."""
        want = [" ".join(str(t).casefold().split()) for t in terms if str(t).strip()]
        if not want:
            return []
        out = []
        for f in self.facts:
            hay = f"{f.subject} {f.attribute} {f.value}".casefold()
            if any(w in hay for w in want):
                out.append(f)
        out.sort(key=lambda f: f.ordinal)
        return out[:limit]

    def conflicts(self):
        seen, pairs = set(), []
        for f in self.facts:
            for g in f.conflicts:
                k = tuple(sorted((f.fid, g)))
                if k not in seen:
                    seen.add(k)
                    pairs.append((f, self._by_fid(g)))
        return [(a, b) for a, b in pairs if b is not None]

    def _by_fid(self, fid):
        return next((f for f in self.facts if f.fid == fid), None)

    def interval_days(self, terms):
        """Every pair of dated facts matching the terms, with the day delta computed IN CODE.

        temporal_reasoning holds 84.7% evidence recall and scores 41.7%. The dates are retrieved;
        the subtraction is what fails. Handing the model a computed number instead of two dates
        removes the step it gets wrong.
        """
        dated = [f for f in self.find(terms, limit=200) if f.when_day is not None]
        out = []
        for i, a in enumerate(dated):
            for b in dated[i + 1:]:
                if a.when_day != b.when_day:
                    out.append((a, b, abs(b.when_day - a.when_day)))
        out.sort(key=lambda t: -t[2])
        return out[:8]

    def render(self, terms=(), limit=40):
        """The ledger block for the evidence pack."""
        facts = self.find(terms, limit=limit) if terms else self.facts[:limit]
        if not facts:
            return ""
        lines = ["[RESOLVED FACTS — extracted at ingest; supersession and conflicts already "
                 "settled. A fact marked CURRENT is the value that holds now.]"]
        lines += [f"  {f.render()}" for f in facts]
        conf = [(a, b) for a, b in self.conflicts() if a in facts or b in facts]
        if conf:
            lines.append("  [THE LEDGER RECORDS A CONTRADICTION]")
            for a, b in conf[:4]:
                lines.append(f"    #{a.ordinal} {a.polarity}: {a.attribute} = {a.display or a.value}")
                lines.append(f"    #{b.ordinal} {b.polarity}: {b.attribute} = {b.display or b.value}")
        return "\n".join(lines)

    def stats(self):
        return {"facts": len(self.facts), "slots": len(self.slots), "calls": self.calls,
                "superseded": sum(1 for f in self.facts if f.valid_to is not None),
                "conflicts": len(self.conflicts()),
                "dated": sum(1 for f in self.facts if f.when_day is not None)}
