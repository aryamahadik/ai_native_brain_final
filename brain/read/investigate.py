"""R8 — Hypothesize (abductive reasoning, Mistral-Medium).

The strong model finally reasons — but only over the distilled, grounded evidence (the
~15-20 survivors + the timeline), never the raw pile. It proposes 2-4 competing root
causes, and for EACH keeps a ledger: evidence_for, evidence_against, and an assessment
(likely / possible / ruled_out). It judges causality from the TIMELINE — a cause must
PRECEDE its effects — not from the jury's noisy vote tally (which is only a prior).

Every fact is referenced as F1..Fn (mapped back to real node ids for clickable
citations). The model is told it may ONLY use the provided facts → it cannot invent.
temperature=0 + fixed seed → the same evidence yields the same hypotheses.
"""
from .. import config
from . import llm, tools


def build_evidence_pack(kg, reduced, bound, top_k=18):
    """Number the strongest distinct survivors F1..Fn and attach the timeline + prior."""
    facts = []
    ref_to_id = {}
    for i, s in enumerate(reduced["survivors"][:top_k]):
        nid = s["id"]
        ref = f"F{i + 1}"
        ref_to_id[ref] = nid
        ts = kg.signal_timestamp(nid) if kg.is_signal(nid) else None
        n = kg.get(nid) or {}
        facts.append({
            "ref": ref, "id": nid,
            "source": f"{n.get('integration') or n.get('node_type')}"
                      f"{('/' + n.get('stream')) if n.get('stream') else ''}",
            "label": kg.label(nid),
            "quote": s.get("evidence_span") or "",
            "time": ts.isoformat()[:19] if ts else None,
            "dup_count": s.get("dup_count", 1),
        })
    tl = tools.timeline(kg, [s["id"] for s in reduced["survivors"]] + bound.get("nodes", []))
    # map timeline rows to fact refs where possible
    id_to_ref = {v: k for k, v in ref_to_id.items()}
    timeline = [{"ref": id_to_ref.get(r["id"]), "time": r["iso"][:19],
                 "source": r["integration"], "label": r["label"]} for r in tl[:16]]
    return {"facts": facts, "ref_to_id": ref_to_id, "timeline": timeline,
            "tally": reduced["hyp_tally"]}


_SYSTEM = (
    "You are a senior incident investigator. You are given a QUESTION, a set of GROUNDED "
    "FACTS (each with a source and a verbatim quote, labelled F1..Fn), a chronological "
    "TIMELINE, and a preliminary hypothesis tally (a NOISY prior — do not trust it over the "
    "evidence). Produce 2 to 4 competing root-cause HYPOTHESES. For EACH hypothesis give: "
    "a one-sentence statement; evidence_for (list of fact refs that support it); "
    "evidence_against (fact refs that contradict it, or [] ); and an assessment of exactly "
    "\"likely\", \"possible\", or \"ruled_out\" with a one-line rationale. JUDGE CAUSALITY "
    "FROM THE TIMELINE: a genuine cause must PRECEDE its effects — if a candidate change "
    "happens AFTER the symptoms, rule it out; if it precedes them and shares entities, it "
    "is more likely. Use ONLY the provided facts — never invent names, versions, or numbers. "
    "Choose the single most likely as \"primary\". Reply with ONLY JSON: "
    "{\"reasoning\": \"<2-3 sentence chain of thought>\", \"primary\": \"H1\", "
    "\"hypotheses\": [{\"id\":\"H1\",\"statement\":\"...\",\"evidence_for\":[\"F1\"],"
    "\"evidence_against\":[],\"assessment\":\"likely\",\"rationale\":\"...\"}]}"
)


def _fmt_facts(facts):
    out = []
    for f in facts:
        t = f"  @{f['time']}" if f["time"] else ""
        q = f' — "{f["quote"]}"' if f["quote"] else ""
        out.append(f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}")
    return "\n".join(out)


def _fmt_timeline(tl):
    return "\n".join(f"  {r['time']} [{r['source']}] {(r['ref'] + ' ') if r['ref'] else ''}{r['label']}"
                     for r in tl) or "  (no timestamped events)"


def _fmt_tally(tally):
    rows = sorted(tally.items(), key=lambda x: -x[1]["score"])
    return "; ".join(f"{h}:{v['score']:+d}" for h, v in rows)


def investigate(kg, query, sub_questions, reduced, bound):
    """R8. Returns {reasoning, primary, hypotheses, evidence_pack}."""
    pack = build_evidence_pack(kg, reduced, bound)
    user = (
        f"QUESTION: {query}\n\n"
        f"GROUNDED FACTS:\n{_fmt_facts(pack['facts'])}\n\n"
        f"TIMELINE (oldest→newest):\n{_fmt_timeline(pack['timeline'])}\n\n"
        f"PRELIMINARY TALLY (prior, noisy): {_fmt_tally(pack['tally'])}\n\nJSON:"
    )
    out = llm.complete_safe(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=900, default=None)
    if not isinstance(out, dict) or not out.get("hypotheses"):
        # degrade: surface the strongest prior hypothesis from the tally
        rows = sorted(pack["tally"].items(), key=lambda x: -x[1]["score"])
        prim = rows[0][0] if rows else "H1"
        hyps = [{"id": h, "statement": v["text"], "evidence_for": [], "evidence_against": [],
                 "assessment": "possible", "rationale": "LLM unavailable; tally-derived"}
                for h, v in rows[:3]]
        return {"reasoning": "Reasoner unavailable — surfaced the strongest prior.",
                "primary": prim, "hypotheses": hyps, "evidence_pack": pack}
    # validate hypothesis fact refs exist
    valid_refs = set(pack["ref_to_id"])
    for h in out["hypotheses"]:
        h["evidence_for"] = [r for r in (h.get("evidence_for") or []) if r in valid_refs]
        h["evidence_against"] = [r for r in (h.get("evidence_against") or []) if r in valid_refs]
        if str(h.get("assessment", "")).lower() not in ("likely", "possible", "ruled_out"):
            h["assessment"] = "possible"
    return {"reasoning": str(out.get("reasoning", ""))[:600],
            "primary": out.get("primary") or out["hypotheses"][0]["id"],
            "hypotheses": out["hypotheses"], "evidence_pack": pack}


if __name__ == "__main__":
    import json
    from . import graph, scope as sm, ppr as pm, score as scm, jury as jm, reduce as rm, bound as bm
    kg = graph.load()
    q = "why are checkouts dropping?"
    subs = ["What recent deploy touched checkout?", "What is the error signature?",
            "Who is impacted and how many?", "When did it start?"]
    sc = sm.scope(kg, q, subs)
    hyps = sm.prelim_hypotheses(q, subs, [t["label"] for t in sc["topics"]],
                                [a["label"] for a in sc["anchors"]["entities"]])
    pool, _ = pm.ppr_recall(kg, sc)
    ids = [n for n, _ in pool]
    ml = scm.score_nodes(q, sc["query_emb"], ids, kg)
    jr = jm.judge(kg, ids, q, hyps)
    red = rm.reduce(jr, ml, kg, hyps)
    bd = bm.bound(kg, red["survivors"])
    res = investigate(kg, q, subs, red, bd)
    print("REASONING:", res["reasoning"], "\n")
    print("PRIMARY:", res["primary"], "\n")
    for h in res["hypotheses"]:
        print(f"[{h['assessment'].upper()}] {h['id']}: {h['statement']}")
        print(f"    for={h['evidence_for']} against={h['evidence_against']}  — {h['rationale']}")
