import re
from datetime import datetime, timezone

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
from . import llm, tools, events as events_mod, detective as detective_mod


def _fact_fingerprint(kg, nid):
    """Stable dedup key — strips repeated metric boilerplate shared across integrations."""
    lbl = (kg.label(nid) or "").lower()
    lbl = re.sub(
        r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", "", lbl, flags=re.I)
    lbl = re.sub(r"multiple customers report[^.]*\.?\s*", "", lbl, flags=re.I)
    lbl = re.sub(r"after the v2\.2\.1v deploy[^.]*\.?\s*", "", lbl, flags=re.I)
    t = re.sub(r"[^a-z0-9]+", " ", lbl).strip()
    return " ".join(t.split()[:14]) or str(nid)


def _stable_survivor_order(kg, survivors, top_k):
    """Chronological + signal id — F# refs stay stable when the survivor set is unchanged."""
    ranked = sorted(survivors, key=lambda s: (-s.get("ml_score", 0.0), s["id"]))
    seen, ordered = set(), []
    for s in ranked:
        fp = _fact_fingerprint(kg, s["id"])
        if fp in seen:
            continue
        seen.add(fp)
        ordered.append(s)
        if len(ordered) >= top_k:
            break
    ordered.sort(key=lambda s: (
        (kg.signal_timestamp(s["id"]) or datetime.max.replace(tzinfo=timezone.utc)).isoformat(),
        s["id"],
    ))
    return ordered


def build_evidence_pack(kg, reduced, bound, top_k=None, event_scan=None):
    top_k = top_k or config.EVIDENCE_PACK_TOP_K
    """Number survivors F1..Fn in chronological order (stable across runs) and attach timeline.
    If `event_scan` is given, append quantified telemetry as E1..En grounded facts."""
    facts = []
    ref_to_id = {}
    for i, s in enumerate(_stable_survivor_order(kg, reduced["survivors"], top_k)):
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
    tl_cap = config.EVIDENCE_TIMELINE_LIMIT
    timeline = [{"ref": id_to_ref.get(r["id"]), "time": r["iso"][:19],
                 "source": r["integration"], "label": r["label"]} for r in tl[:tl_cap]]

    # ── telemetry evidence (E-refs) — counts of REAL rows, each premise IS the grounded
    # aggregate (a single event node can't entail an aggregate, so we NLI-check E-claims
    # against the computed line itself). A sample failing event id makes the cite clickable.
    event_facts, event_premise = [], {}
    if event_scan:
        samples = event_scan.get("sample_failures") or []
        for i, line in enumerate(events_mod.evidence_lines(event_scan)):
            ref = f"E{i + 1}"
            sample_id = samples[i % len(samples)]["id"] if samples else None
            event_facts.append({"ref": ref, "line": line, "id": sample_id})
            event_premise[ref] = line
            ref_to_id[ref] = sample_id

    return {"facts": facts, "ref_to_id": ref_to_id, "timeline": timeline,
            "tally": reduced["hyp_tally"], "event_facts": event_facts,
            "event_premise": event_premise, "event_scan": event_scan}


_SYSTEM = (
    "You are a senior incident investigator working across 18 SaaS tools (code, tickets, "
    "payments, product analytics, monitoring, docs, chat). You are given a QUESTION, GROUNDED "
    "FACTS (F1..Fn with @times), TELEMETRY (E1..En), a CHRONOLOGICAL TIMELINE, GRAPH CHAINS "
    "(how records link via edges), and a noisy preliminary tally. Produce 2 to 4 COMPETING "
    "root-cause HYPOTHESES.\n\n"
    "For EACH hypothesis: a one-sentence statement naming exactly ONE distinct, specific cause "
    "(never join two unrelated causes with 'or'); evidence_for (F#/E# refs that support it); "
    "evidence_against (F#/E# refs that undercut it, or [] ); assessment — \"likely\", "
    "\"possible\", or \"ruled_out\" — with a one-line rationale.\n\n"
    "CAUSALITY DISCIPLINE (critical, anti-hallucination):\n"
    "• A cause must PRECEDE its effects in the timeline and connect through grounded edges/"
    "chains. If the candidate cause appears AFTER the symptom, it cannot be the cause — say so.\n"
    "• A shared-entity, similarity, or temporal-proximity link is CORRELATION, not proof. Do "
    "NOT mark a hypothesis \"likely\" on correlation alone — it needs a literal-text link "
    "(an edge/quote that states cause/fix/dependency) OR strong corroboration across ≥2 "
    "DISTINCT sources/tools.\n"
    "• Name CONFOUNDERS and genuine ALTERNATIVES — include at least one hypothesis that is an "
    "external/third-party or pre-existing/unrelated cause, so the panel isn't one-sided.\n"
    "• Two real contributing causes can coexist; if so, keep them as separate hypotheses and "
    "note the interaction in the rationale — do not merge them.\n\n"
    "EVIDENCE HONESTY:\n"
    "• Use ONLY the provided facts/telemetry — never invent versions, numbers, dates, ids, or "
    "names, and never cite an F#/E# that is not listed.\n"
    "• If the evidence is thin or mixed, the strongest hypothesis is at most \"possible\", not "
    "\"likely\". Do not manufacture confidence the evidence doesn't support.\n"
    "• The PRELIMINARY TALLY is noisy PRIOR signal — weigh it, but let the timeline, chains, "
    "and grounded evidence decide; do not just echo the highest tally.\n\n"
    "Choose the single best-supported hypothesis as \"primary\" (break ties by: literal-edge "
    "support > corroboration across distinct tools > correct time-order > tally). If nothing "
    "is well supported, still pick the least-unsupported as primary and mark it \"possible\".\n\n"
    "Reply with ONLY JSON: {\"reasoning\": \"<2-3 sentence chain of thought>\", "
    "\"primary\": \"H1\", \"hypotheses\": [{\"id\":\"H1\",\"statement\":\"...\","
    "\"evidence_for\":[\"F1\",\"E1\"],\"evidence_against\":[],\"assessment\":\"likely\","
    "\"rationale\":\"...\"}]}"
)


def _fmt_facts(facts):
    out = []
    for f in facts:
        t = f"  @{f['time']}" if f["time"] else ""
        q = f' — "{f["quote"]}"' if f["quote"] else ""
        out.append(f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}")
    return "\n".join(out)


def _fmt_events(event_facts):
    return "\n".join(f"{e['ref']} [telemetry]: {e['line']}" for e in (event_facts or [])) \
        or "  (no telemetry scanned)"


def _fmt_timeline(tl):
    return "\n".join(f"  {r['time']} [{r['source']}] {(r['ref'] + ' ') if r['ref'] else ''}{r['label']}"
                     for r in tl) or "  (no timestamped events)"


def _fmt_tally(tally):
    rows = sorted(tally.items(), key=lambda x: -x[1]["score"])
    return "; ".join(f"{h}:{v['score']:+d}" for h, v in rows)


def investigate(kg, query, sub_questions, reduced, bound, event_scan=None):
    """R8. Returns {reasoning, primary, hypotheses, evidence_pack}."""
    pack = build_evidence_pack(kg, reduced, bound, event_scan=event_scan)
    detective_mod.enrich_evidence_pack(kg, pack, bound, reduced)
    chains_txt = detective_mod.fmt_chains_block(pack.get("graph_chains") or [])
    user = (
        f"QUESTION: {query}\n\n"
        f"GROUNDED FACTS:\n{_fmt_facts(pack['facts'])}\n\n"
        f"TELEMETRY EVIDENCE:\n{_fmt_events(pack['event_facts'])}\n\n"
        f"TIMELINE (oldest→newest):\n{_fmt_timeline(pack['timeline'])}\n\n"
        f"GRAPH CHAINS:\n{chains_txt}\n\n"
        f"PRELIMINARY TALLY (prior, noisy): {_fmt_tally(pack['tally'])}\n\nJSON:"
    )
    # R8 hypothesize feeds the agent + pack + timeline → MUST be deterministic (REASON_MODEL),
    # not the thinking model, or the whole chain+dates vary run-to-run.
    out = llm.complete_safe(user, model=config.REASON_MODEL, system=_SYSTEM,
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
    # validate hypothesis fact refs exist (F-survivors AND E-telemetry refs)
    valid_refs = set(pack["ref_to_id"]) | set(pack.get("event_premise", {}))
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
