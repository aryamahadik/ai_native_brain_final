"""R5-judge — the Node-Jury (the novel core).

A swarm of cheap Ministral-3B jurors, ONE per candidate node, each reading just that
node in a fresh context (embarrassingly parallel, ZERO hop-to-hop drift). Each juror
does only what a 3B model is reliable at — CATEGORICAL judgment + extractive grounding,
never a float:

  • relevant?           — does this node bear on the question (confirm OR refute counts)
  • stance per hypothesis — confirm / refute / neutral
  • evidence_span        — a quote copied VERBATIM from THIS node's text
  • suggest_next         — a short next-hop hint (aggregated for the consensus frontier)

THE GROUNDING LOCK: a non-neutral stance REQUIRES a verbatim span that actually occurs
in the node's text. We re-validate that the quote is a real substring; if it isn't, the
stance is forced to neutral. A 3B model literally cannot take a position it cannot quote
→ a hallucination floor by construction.

Determinism: temperature=0 + fixed seed (same node → same vote). JURY_VOTES is dynamic:
1 vote (default) is exactly reproducible at a third of the calls; votes>1 get PER-VOTE
seeds (real self-consistency samples — byte-identical repeats would make the majority
meaningless, which is exactly what the old fixed-seed ×3 setup did).
"""
from collections import Counter

from .. import config
from . import llm

_SYSTEM = (
    "You are ONE juror on a panel. You are shown a single piece of evidence (one node) "
    "from a company's data and must judge ONLY that node for an investigation. Follow "
    "these rules exactly:\n"
    "1. Decide if the node is RELEVANT to the question — relevant=true if it CONFIRMS or "
    "REFUTES any hypothesis, or directly answers the question; else relevant=false.\n"
    "2. For each hypothesis give a stance: \"confirm\" (node's text supports it), \"refute\" "
    "(node's text contradicts it), or \"neutral\".\n"
    "3. Any \"confirm\" or \"refute\" REQUIRES an evidence_span: a short phrase copied "
    "VERBATIM — exact characters — from the NODE TEXT below. If you cannot copy such a "
    "quote, you MUST use \"neutral\" and an empty evidence_span. Never paraphrase, never "
    "invent, never use outside knowledge.\n"
    "4. suggest_next: optionally name one entity or link worth examining next (short).\n"
    "Reply with ONLY a JSON object, no prose."
)

# A topic/voice investigation asks an evidence-selection question that is
# fundamentally different from a causal investigation.  The caller has already
# performed an exact, deterministic subject-term match, so asking a small juror to
# decide whether a product description "confirms or refutes" a causal hypothesis
# makes it reject useful, literal discussion records.  This narrow prompt keeps the
# same extractive grounding lock while asking the jury the question it can actually
# answer: is this direct record safe to include in a bounded inventory?
_LANDSCAPE_SYSTEM = (
    "You are ONE juror selecting records for a rigorous topic-discussion inventory. "
    "The record has already passed an exact subject-term match. Decide only whether "
    "the record itself is a usable, direct statement about that subject. Customer "
    "feedback, tickets, reviews, product descriptions, and factual source summaries "
    "are all usable, but they must not be treated as prevalence or as a causal claim.\n"
    "Return relevant=true and H1=confirm when the record is a readable direct "
    "statement about the subject; use false/neutral only when it is actually unrelated "
    "or unusable. Copy a short evidence_span VERBATIM from NODE TEXT that establishes "
    "the direct statement. Never paraphrase or invent. Reply ONLY with JSON."
)


def _fmt_hyps(hyps):
    return "\n".join(f"{h['id']}: {h['text']}" for h in hyps)


def build_user(kg, nid, question, hyps):
    ctx = kg.node_context(nid)
    links = "; ".join(ctx["edges"][:6]) or "(none)"
    shape = ('{"relevant": true, "stance": {' +
             ", ".join(f'"{h["id"]}": "neutral"' for h in hyps) +
             '}, "evidence_span": "", "suggest_next": []}')
    return (
        f"QUESTION: {question}\n\n"
        f"HYPOTHESES:\n{_fmt_hyps(hyps)}\n\n"
        f"NODE [{ctx.get('type')}"
        f"{('/' + ctx['integration']) if ctx.get('integration') else ''}]: {ctx.get('label','')}\n"
        f"NODE TEXT:\n\"\"\"{ctx.get('text','')}\"\"\"\n"
        f"NODE LINKS: {links}\n\n"
        f"Reply with JSON exactly like: {shape}\nJSON:"
    )


def build_landscape_user(kg, nid, question, subjects, hyps):
    """Prompt an extractive, source-agnostic eligibility check for topic inventory."""
    ctx = kg.node_context(nid)
    shape = ('{"relevant": true, "stance": {' +
             ", ".join(f'"{h["id"]}": "confirm"' for h in hyps) +
             '}, "evidence_span": "", "suggest_next": []}')
    return (
        f"QUESTION: {question}\n"
        f"SUBJECT TERMS ALREADY MATCHED: {', '.join(subjects or [])}\n\n"
        f"NODE [{ctx.get('type')}"
        f"{('/' + ctx['integration']) if ctx.get('integration') else ''}]: {ctx.get('label','')}\n"
        f"NODE TEXT:\n\"\"\"{ctx.get('text','')}\"\"\"\n\n"
        f"Reply with JSON exactly like: {shape}\nJSON:"
    )


def _norm(s):
    return " ".join(str(s or "").lower().split())


def _grounded(span, node_text):
    """True if `span` is a real verbatim substring of the node text (whitespace- and
    case-insensitive, min length 3). Strips wrapping quotes the model may add."""
    s = str(span or "").strip().strip('"').strip("'").strip()
    if len(s) < 3:
        return False
    return _norm(s) in _norm(node_text)


def _truthy(v):
    return v is True or str(v).strip().lower() in ("true", "yes", "1")


def _aggregate(nid, node_text, votes, hyp_ids):
    """Fold N votes for one node into a grounded consensus."""
    counts = {h: {"confirm": 0, "refute": 0, "neutral": 0} for h in hyp_ids}
    valid = 0
    grounded_relevant = 0   # votes that said relevant AND quoted a real span
    spans, hints = [], []
    for v in votes:
        if not isinstance(v, dict):
            continue
        valid += 1
        span = str(v.get("evidence_span") or "").strip().strip('"').strip("'").strip()
        is_grounded = _grounded(span, node_text)
        st = v.get("stance") or {}
        took_position = False
        for h in hyp_ids:
            s = str(st.get(h, "neutral")).strip().lower()
            if s not in ("confirm", "refute", "neutral"):
                s = "neutral"
            if s in ("confirm", "refute") and not is_grounded:
                s = "neutral"            # ← the grounding lock
            if s != "neutral":
                took_position = True
            counts[h][s] += 1
        relevant = _truthy(v.get("relevant")) or took_position
        if relevant and is_grounded:
            grounded_relevant += 1
        if is_grounded and span:
            spans.append(span)
        for hint in (v.get("suggest_next") or []):
            if isinstance(hint, str) and hint.strip():
                hints.append(hint.strip()[:120])

    # majority stance per hypothesis (must clear half of the valid votes, else neutral)
    stance = {}
    for h in hyp_ids:
        c = counts[h]
        best = max(("confirm", "refute"), key=lambda k: c[k])
        stance[h] = best if c[best] > (valid / 2.0) else "neutral"

    span = Counter(spans).most_common(1)[0][0] if spans else ""
    consensus = (grounded_relevant / valid) if valid else 0.0
    return {
        "id": nid,
        "votes": valid,
        "vote_errors": max(0, len(votes) - valid),  # failed calls (429/timeout) — honesty stat
        "consensus": round(consensus, 3),         # frac of votes: relevant AND grounded
        "stance": stance,
        "stance_counts": counts,
        "evidence_span": span,
        "span_grounded": bool(span),
        "suggest_next": list(dict.fromkeys(hints))[:5],
    }


def judge(kg, node_ids, question, hypotheses, votes=None, on_progress=None,
          landscape_subjects=None):
    """Run the jury over `node_ids`. Returns a list of per-node aggregates aligned with
    node_ids. `hypotheses` is a list of {id, text}."""
    votes = votes or config.JURY_VOTES
    hyp_ids = [h["id"] for h in hypotheses]
    texts = [kg.node_text(nid) for nid in node_ids]
    landscape_subjects = list(landscape_subjects or [])
    prompts = ([build_landscape_user(kg, nid, question, landscape_subjects, hypotheses)
                for nid in node_ids]
               if landscape_subjects else
               [build_user(kg, nid, question, hypotheses) for nid in node_ids])
    batched = llm.judge_batch(prompts, model=config.JURY_MODEL, votes=votes,
                              system=(_LANDSCAPE_SYSTEM if landscape_subjects else _SYSTEM),
                              json_mode=True, max_tokens=280,
                              on_progress=on_progress)
    return [_aggregate(node_ids[i], texts[i], batched[i], hyp_ids)
            for i in range(len(node_ids))]


if __name__ == "__main__":
    from . import graph, scope as scope_mod, ppr as ppr_mod
    kg = graph.load()
    q = "why are checkouts dropping?"
    sc = scope_mod.scope(kg, q, ["What recent deploy touched checkout?",
                                 "What is the error signature?", "Who is impacted?"])
    hyps = scope_mod.prelim_hypotheses(q, ["What recent deploy touched checkout?"],
                                       [t["label"] for t in sc["topics"]],
                                       [a["label"] for a in sc["anchors"]["entities"]])
    pool, _ = ppr_mod.ppr_recall(kg, sc)
    sample = [nid for nid, _ in pool[:12]]
    print("HYPOTHESES:", [(h["id"], h["text"][:50]) for h in hyps], "\n")
    res = judge(kg, sample, q, hyps, votes=3)
    for r in res:
        print(f"[{r['consensus']:.2f}] {kg.label(r['id'])[:46]:46s} "
              f"stance={ {k:v for k,v in r['stance'].items() if v!='neutral'} } "
              f"span={r['evidence_span'][:40]!r}")
