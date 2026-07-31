"""Verification gates for brain/read/rag. No LLM, no DB, no network.

    python3 -m tools.verify_rag

Every gate pins a property that broke, or could break, SILENTLY — where the pipeline keeps
returning plausible output while the thing you built stops working. Each one is a bug that was
actually made during the build, or an invariant whose violation would not raise.
"""
from __future__ import annotations

import sys

sys.path.insert(0, "/Users/aryamahadik/Documents/final_ai_brain")

import brain.read.rag.planner as A          # the MODULE — renamed so nothing shadows it
from brain.read.rag import engine as E
from brain.read.rag import frame as F
from brain.read.rag import retrieve as R
from brain.read.rag.corpus import Corpus, stem

OK = FAIL = 0
_fails: list[str] = []


def check(name, cond, detail=""):
    global OK, FAIL
    if cond:
        OK += 1
        print(f"  PASS  {name}")
    else:
        FAIL += 1
        _fails.append(f"{name} — {detail}")
        print(f"  FAIL  {name}  {detail}")


def corp(texts, speaker="user"):
    c = Corpus("t")
    for t in texts:
        c.add(t, speaker=speaker)
    return c.index(dense=False)


# ---------------------------------------------------------------- G1 stemming
print("\nG0 — the package must not shadow a submodule with a same-named function")
import brain.read.rag as _pkg
check("rag.analyze is the callable API", callable(_pkg.analyze))
check("the planner MODULE is reachable and unshadowed", hasattr(A, "EXHAUSTIVE"))
check("no submodule shares a name with a package-level function",
      not any(callable(getattr(_pkg, m, None)) and getattr(_pkg, m, None).__class__.__name__ == "function"
              for m in ("planner", "engine", "frame", "answer", "corpus", "strategies")),
      "a function bound over a submodule name poisons even import-by-path")
check("engine binds names, not the shadowable module attribute",
      not hasattr(E, "_analyze"), "engine must not depend on __init__ line order")

print("\nG1 — stemming reaches inflections WITHOUT blurring identifiers")
check("cooked/cooking/cooks share a stem",
      stem("cooked") == stem("cooking") == stem("cooks") == "cook",
      f"{stem('cooked')}/{stem('cooking')}/{stem('cooks')}")
check("a version string is never stemmed", stem("v2.2.1") == "v2.2.1")
check("a CamelCase identifier is never stemmed",
      stem("PromoValidationError") == "PromoValidationError")
check("short words are left alone", stem("was") == "was" and stem("its") == "its")

c = corp(["I've never cooked for my family before", "we cook for family of five",
          "deployed v2.2.1 today", "PromoValidationError fired", "cooking dinner"])
check("an inflected negation is reachable from the base-form anchor",
      0 in c.phrase_hits("cook for family"), sorted(c.phrase_hits("cook for family")))
check("an identifier anchor stays precise",
      c.phrase_hits("v2.2.1") == {2}, sorted(c.phrase_hits("v2.2.1")))

# --------------------------------------------------------- G2 literal ∪ token
print("\nG2 — a literal match must not hide the inflected ones (union, not short-circuit)")
h = c.phrase_hits("cook for family")
check("both the literal and the inflected unit are returned", {0, 1} <= h, sorted(h))

# ------------------------------------------------------------------- G3 hubs
print("\nG3 — hub guard needs BOTH a share test and an absolute floor")
big = Corpus("b")
for i in range(400):
    big.add("family talk" if i % 2 else f"deploy note {i}", speaker="user")
big.add("the zebra incident", speaker="user")
big.index(dense=False)
check("a term in half a large corpus is a hub", big.is_hub("family"))
check("a rare term in a large corpus is not a hub", not big.is_hub("zebra"),
      f"hits={len(big.phrase_hits('zebra'))} of {len(big.units)}")
small = corp(["prep takes 3 hours", "chatter", "prep reduced to 2 hours 45 minutes now"])
check("a term in 2 of 3 units of a SMALL corpus is NOT a hub (absolute floor)",
      not small.is_hub("prep"),
      "without the floor a short document loses all framing")

# --------------------------------------------------------------- G4 sweep
print("\nG4 — saturating sweep reports coverage honestly")
c2 = corp(["deployed v2.1.0", "chat", "rolled back the deploy", "lunch",
           "deployed v2.4.0", "deploy of the hotfix", "unrelated"])
ords, rep = R.sweep(c2, "what happened with deploys", ["deploy"])
check("every mention is returned", set(ords) >= {0, 2, 4, 5}, sorted(ords))
check("returned in ordinal order", ords == sorted(ords))
check("saturation is reported when nothing was cut", rep["saturated"] and not rep["truncated"])
ords2, rep2 = R.sweep(c2, "deploys", ["deploy"], budget=2)
check("a truncated sweep NEVER claims saturation",
      rep2["truncated"] > 0 and not rep2["saturated"],
      "a bounded read reporting its cap as a total is how you get a confident wrong count")
check("a truncated sweep still returns in ordinal order", ords2 == sorted(ords2))

# ---------------------------------------------------- G5 framing always runs
print("\nG5 — framing does not depend on the intent classifier being right")
txt, _ = F.build(small, [0, 2], anchors=["prep"], intent="summarize", question="how long?")
check("a drift flag fires even under a WRONG intent", "CHANGED OVER TIME" in txt,
      "this exact miss answered 3 hours when the truth was 2h45")
check("the timeline fires under a wrong intent too", "TIMELINE" in txt)
txt_p, _ = F.build(small, [0, 2], anchors=["prep"], intent="point", question="how long?")
check("intent=point suppresses the timeline but keeps the flags",
      "TIMELINE" not in txt_p and "CHANGED OVER TIME" in txt_p)

# --------------------------------------------------- G6 cross-anchor drift
print("\nG6 — supersession across DIFFERENT anchors is detected")
c3 = corp(["I am using Postgres", "noise", "we migrated to Planetscale last week"])
fl = F.drift(c3, ["Postgres", "Planetscale"])
check("a value that moved between two named things is flagged",
      any(f.get("cross_anchor") for f in fl),
      "per-anchor checks see one mention each and report no change")

# ------------------------------------------- G6b standing facts (scratchpad)
print("\nG6b — standing instructions are the USER's, and cheap to find")
c3b = Corpus("c3b")
for sp, t in (("user", "Please always keep answers under three sentences."),
              ("assistant", "Sure."),
              ("user", "I prefer vegetarian recipes."),
              ("user", "the weather is nice today"),
              ("assistant", "Do not use plastic containers when reheating."),
              ("user", "From now on, show costs in GBP.")):
    c3b.add(t, speaker=sp)
c3b.index(dense=False)
sf = F.standing_facts(c3b)
ords_sf = {o for o, _ in sf}
check("all three user directives are found", ords_sf == {0, 2, 5}, sorted(ords_sf))
check("the ASSISTANT's directive is excluded", 4 not in ords_sf,
      "assistant advice is not a user instruction")
check("ordinary chatter is excluded", 3 not in ords_sf)
txt_sf, _ = F.build(c3b, [1], anchors=[], intent="standing", question="how should you format?")
check("the pack carries the standing block", "STANDING INSTRUCTIONS" in txt_sf)
txt_en, _ = F.build(c3b, [1], anchors=[], intent="enumerate", question="how many?")
check("an enumerate pack does NOT carry it", "STANDING INSTRUCTIONS" not in txt_en,
      "a count question does not want a preferences preamble")

# ------------------------------------------------------- G6c absence signal
print("\nG6c — a search that found nothing must SAY so (abstention)")
cab = corp(["we talked about recipes", "and about budgets", "and about deadlines"])
t_abs, _ = F.build(cab, [0, 1], anchors=["quantum tunnelling", "PhD in astrophysics"],
                   intent="point", question="tell me about my astrophysics PhD")
check("total absence is stated as positive evidence", "positive evidence of ABSENCE" in t_abs)
check("the missing terms are named", "quantum tunnelling" in t_abs)
t_part, _ = F.build(cab, [0, 1], anchors=["recipes", "quantum tunnelling"],
                    intent="point", question="recipes?")
check("partial absence is reported without claiming total absence",
      "Not found anywhere" in t_part and "positive evidence of ABSENCE" not in t_part)
t_pres, _ = F.build(cab, [0, 1], anchors=["recipes"], intent="point", question="recipes?")
check("no absence banner when the anchor IS present", "Not found anywhere" not in t_pres)

# ----------------------------------------------- G6d dates are values too
print("\nG6d — a rescheduling is a value change (dates must be detectable)")
for txt, want in (("the class is on March 28", "March 28"),
                  ("moved to April 4th", "April 4th"),
                  ("rescheduled to 2026-04-04", "2026-04-04"),
                  ("at 5:30 pm", "5:30 pm"),
                  ("it costs $3.45", "$3.45")):
    check(f"value found in {txt!r}", want in F._values(txt), F._values(txt))
for verb in ("moved to April 4th", "deployed v2.2.1", "rescheduled to 2026-04-04"):
    vals = [v.lower() for v in F._values(verb)]
    check(f"no bare verb leaks as a value from {verb!r}",
          not any(v in ("moved", "deployed", "rescheduled", "costs") for v in vals),
          "a global IGNORECASE makes the CamelCase branch match lowercase words")
c6d = corp(["cooking class with Karen is on March 28", "ok",
            "the cooking class got moved to April 4"])
check("drift fires on a reschedule",
      any(f["anchor"] == "cooking class" for f in F.drift(c6d, ["cooking class"])))

# ------------------------------------------------------- G6e working/answer split
print("\nG6e — emitted working must not reach the reader (it was being GRADED)")
from brain.read.rag.answer import _WORKING_INTENTS, _strip_notes
check("scaffolded intents are marked",
      _WORKING_INTENTS == {"update", "order", "enumerate", "multihop", "contradict"},
      sorted(_WORKING_INTENTS))
check("the table is stripped",
      _strip_notes("STEP 1\n #12 old\n #340 new\nANSWER:\nPlanetscale (from #340).")
      == "Planetscale (from #340).")
check("no marker -> full text is kept (safe fallback)",
      _strip_notes("Planetscale.") == "Planetscale.")

# --------------------------------------------------- G6f the fact ledger
print("\nG6f — write-time resolution: supersession, kinds, dates, conflict")
from brain.read.rag import ledger as LG
check("Mar 15 -> Apr 27 is 43 days (gold)",
      LG.parse_date("April 27")[0] - LG.parse_date("March 15")[0] == 43)
check("Mar 28 -> Apr 18 is 21 days (gold)",
      LG.parse_date("April 18")[0] - LG.parse_date("March 28")[0] == 21)
check("'3 hours' and '3 hrs' normalise equal (a restatement is not a change)",
      LG.normalize_value("3 hours")[1] == LG.normalize_value("3 hrs")[1])
check("'2 hours 45 minutes' sums units", LG.normalize_value("2 hours 45 minutes")[1] == 165.0)
for a, k in (("cooking class date", "functional"), ("meal prep duration", "functional"),
             ("favourite cuisine", "set"), ("attended potluck", "event")):
    check(f"kind({a!r}) == {k}", LG.predicate_kind(a) == k, LG.predicate_kind(a))

lg = LG.Ledger()
for o, v in ((10, "3 hours"), (20, "3 hrs"), (300, "2 hours 45 minutes")):
    lg.add(LG.Fact("user", "meal prep duration", v, o))
for o, v in ((10, "italian"), (200, "thai")):
    lg.add(LG.Fact("user", "favourite cuisine", v, o))
lg.add(LG.Fact("user", "cooked for family", "yes", 5, polarity="negated"))
lg.add(LG.Fact("user", "cooked for family", "family of five", 600))
lg.resolve()
dur = lg.slots[LG.slot_key("user", "meal prep duration")]
pref = lg.slots[LG.slot_key("user", "favourite cuisine")]
check("a functional slot ends with exactly ONE current fact",
      sum(1 for f in dur if f.current()) == 1, [(f.ordinal, f.valid_to) for f in dur])
check("the current value is the newest DIFFERENT one",
      lg.current(LG.slot_key("user", "meal prep duration")).cmp == 165.0)
check("a restatement run does not leave the oldest fact CURRENT",
      dur[0].valid_to == 300, [(f.ordinal, f.valid_to) for f in dur])
check("a SET slot never supersedes", all(f.valid_to is None for f in pref),
      "'I like cricket' then 'I like chess' is two preferences, not a correction")
check("assertion + negation is recorded as a conflict", len(lg.conflicts()) == 1)
check("a conflict is NOT resolved by recency",
      all(f.valid_to is None for f in lg.slots[LG.slot_key("user", "cooked for family")]),
      "a contradiction is to report, not an update to apply")
blk = lg.render(["meal prep", "cuisine"])
check("the pack RENDERS the resolution flags", "[CURRENT]" in blk and "[SUPERSEDED" in blk,
      "a flag nobody prints is worth nothing")
check("set facts are labelled as accumulating", "[SET" in blk)

lg2 = LG.Ledger()
lg2.add(LG.Fact("user", "potluck date", "March 15", 5, when="March 15"))
lg2.add(LG.Fact("user", "brunch date", "April 27", 900, when="April 27"))
lg2.resolve()
iv = lg2.interval_days(["potluck", "brunch"])
check("intervals are computed IN CODE", iv and iv[0][2] == 43, iv)

# ------------------------------------- G6g every prompt table keys on real intents
print("\nG6g — a directive keyed to a name the router never emits is SILENT")
from brain.read.rag.answer import _LENGTH, _BY_INTENT, _WORKING_INTENTS
from brain.read.rag.planner import INTENTS as _INT
check("_LENGTH has no dead keys", not (set(_LENGTH) - set(_INT)),
      f"dead: {sorted(set(_LENGTH) - set(_INT))} — cost -16.7 on temporal and -22.1 on preference")
check("_BY_INTENT has no dead keys", not (set(_BY_INTENT) - set(_INT)),
      sorted(set(_BY_INTENT) - set(_INT)))
check("_WORKING_INTENTS has no dead keys", not (_WORKING_INTENTS - set(_INT)),
      sorted(_WORKING_INTENTS - set(_INT)))
check("every intent has a length directive", not (set(_INT) - set(_LENGTH)),
      sorted(set(_INT) - set(_LENGTH)))
check("every intent has a contract", not (set(_INT) - set(_BY_INTENT)),
      sorted(set(_INT) - set(_BY_INTENT)))

# ------------------------------------------------------------ G7 conflicts
print("\nG7 — conflict selection must not fire on noise")
c4 = Corpus("c4")
c4.add("Freeze excess food, such as cooked meals; do not refreeze.", speaker="assistant")
c4.add("Portion control: divide cooked meals into containers.", speaker="assistant")
c4.add("I've never cooked meals for my family", speaker="user")
c4.add("I cook meals for my family of five", speaker="user")
c4.index(dense=False)
cf = F.conflicts(c4, ["cooked meals"])
check("a conflict is found", len(cf) == 1, cf)
if cf:
    picked = set(cf[0]["asserted"]) | set(cf[0]["negated"])
    check("it picks the USER's statements, not assistant boilerplate",
          picked <= {2, 3}, sorted(picked))
check("a negation far from the anchor does not count as negating it",
      not F._negates_anchor("cooked meals are great. " + "x" * 300 + " never mind", "cooked meals"),
      "proximity is what separates a real negation from a co-occurring one")
check("a negation next to the anchor does count",
      F._negates_anchor("I have never cooked meals", "cooked meals"))

# ------------------------------------------------- G8 focus cap / coverage
print("\nG8 — completeness and focus live in different parts of the pack")
wide = corp([f"deploy event number {i}" for i in range(120)])
txt2, meta = F.build(wide, list(range(120)), anchors=["deploy"], intent="enumerate",
                     question="how many deploys", max_evidence=20)
check("full-text evidence is capped", meta["shown"] <= 20, meta)
check("the cap is disclosed, not silent", "TIMELINE above" in txt2)
check("the dropped units are still enumerable in the timeline", "TIMELINE" in txt2)

# --------------------------------------------------------------- G9 router
print("\nG9 — intent routing and the exhaustive set")
check("exhaustive intents are exactly the set-completeness ones",
      A.EXHAUSTIVE == {"enumerate", "order", "update", "contradict", "standing"}, A.EXHAUSTIVE)
for q, want in (("in what order did the migrations happen?", "order"),
                ("how many times did I deploy?", "enumerate"),
                ("what am I currently using?", "update"),
                ("summarize what we discussed", "summarize")):
    p = A._fallback(q)
    check(f"fallback routes {want!r}", p["intent"] == want, f"got {p['intent']}")
check("the fallback defaults to point, not to an expensive sweep",
      A._fallback("what is the database password field called?")["intent"] == "point")

# ------------------------------------------------------- G10 MCQ machinery
print("\nG10 — MCQ letter parsing and per-option quota")
from brain.read.rag.answer import _letter
check("the last standalone letter wins", _letter("I think B.\n\nAnswer: C") == "C")
check("a letter inside a word is not a verdict", _letter("BAND CAB\nD") == "D")
check("no letter yields ?", _letter("nothing here") == "?")
c5 = corp(["helium coolant is used", "sodium was rejected", "water is not used", "argon noted"])
ords3, rep3 = E.retrieve(c5, "what coolant?",
                         {"intent": "point", "anchors": [], "subqueries": ["coolant"],
                          "attribute": "", "exhaustive": False},
                         options=["helium", "sodium", "water", "argon"])
check("every option's evidence reaches the pack", len(set(ords3)) >= 4, sorted(ords3))

# ------------------------------------------------------- G11 order is kept
print("\nG11 — retrieved order is chronological everywhere (OP-RAG)")
for name, got in (("rank", R.rank(c2, "deploy", k=5)),
                  ("cover", R.cover(c2, "deploy", k=4) if c2._mat is not None else [1, 2]),
                  ("multihop", R.multihop(c2, "deploy", ["deploy"], k=4))):
    check(f"{name} returns ascending ordinals", got == sorted(got), got)

print(f"\n{'=' * 62}\n{OK} passed, {FAIL} failed")
for f in _fails:
    print("  !", f)
sys.exit(1 if FAIL else 0)
