"""initiatives.from_docs — build an INVESTIGATION-SHAPED result from ATTACHED DOCUMENTS ONLY.

WHAT THIS IS FOR
    The manual "New initiative" modal now accepts files. When files are attached, the AI studies
    ONLY those documents and fills the initiative the way a real investigation does — problem
    statement, hypotheses, solutions, clusters, a confidence score. This module produces the ONE
    thing that makes that possible: a `result` dict of the SAME SHAPE the investigation ships, so
    every existing build helper in server.py (`derive_identify`, `_generate_problem_statement`,
    `_cluster_signals_embed`, `_generate_default_solutions`, `_build_validate_graph`,
    `_build_validate_confidence`, `_build_initiative_cards`) runs over it UNCHANGED.

    That is the whole design. There is no parallel build path, no second set of card builders, and
    no new storage shape — the documents are turned into evidence, and the existing machinery does
    the rest. (Same doctrine as CLAUDE.md §0be: "reuse, not a second path".)

THE ANTI-HALLUCINATION CONTRACT (CLAUDE.md §7 — the part that is non-negotiable)
    A document is not a knowledge graph. It is a set of claims someone wrote down. So every step
    here is built to make an ungrounded claim IMPOSSIBLE to ship, not merely unlikely:

    1. EXCERPTS ARE THE EVIDENCE UNIT, not whole files. `config.NLI_MAX_CHARS` is 400 — a premise
       longer than that is truncated, so grounding a claim against a whole 60k-char PDF would be
       checking it against the document's first paragraph and calling the rest verified. Each
       excerpt is a real, addressable passage with a stable id.

    2. EVERY CITED FACT MUST BE A VERBATIM QUOTE THAT WE FIND IN THE FILE. The model is required to
       return the exact sentence it is relying on; `_locate_quote` then searches the real document
       text for it. A quote we cannot find is DROPPED — the hypothesis keeps its other evidence, or
       loses its citation entirely. This is the same lock the read path's jury uses ("no verbatim
       span → neutral", §0d), and it is what stops a confident-sounding sentence the file never
       contained from becoming a cited fact.

    3. THE NLI GATE IS REAL, NOT ASSUMED. `brain.verifier.entailment_scores` (DeBERTa-v3, the SAME
       gate as R11) scores each (excerpt, hypothesis) pair, and `grounding.pass_rate` is the
       measured entailed/checked. This matters more than it looks: `server._build_validate_confidence`
       reads `grounding.pass_rate` and, when it is ABSENT, falls back to `0.7` — which would score
       17.5/25 for "grounding strength" and print "0/0 claims NLI-verified (70% grounded)" under a
       document nobody checked. Emitting a real pass_rate is what keeps that number honest. When
       the verifier is genuinely unavailable we ship `pass_rate: None` and say so, rather than
       inventing one.

    4. CONFIDENCE IS CAPPED AT "medium", ALWAYS. Documents are self-reported and uncorroborated: a
       PRD asserting a cause is evidence about what the team believes, not a measurement of
       production. `initiatives.store._CONF_BAND` puts medium at 55-76%, which is the honest ceiling
       for "the documents clearly say this, and nothing outside the documents confirms it". This
       mirrors the read path's `_causal_confidence_cap` (§0ba), which caps a causal hypothesis at
       medium for the structurally identical reason.

    5. NO FABRICATED GRAPH. `subgraph.edges` is deliberately EMPTY. `_build_validate_confidence`
       scores `graph_connectivity` from the edge count, so minting "related" edges between two
       paragraphs of the same file would manufacture confidence out of nothing. There is no
       knowledge graph behind a document, so that factor scores 0 and the UI says why.

WHAT THE CALLER OWES US
    `documents` = [{"name": str, "text": str, "ext": str}] — already extracted (server.py owns
    extraction via `chat_files.extract_text`, and reuses the SAME result when it later attaches the
    file, so nothing is OCR'd twice).

This module makes NO database calls and holds NO auth context, so it is safe to run on the
background build thread. Its only side effects are LLM + NLI calls.
"""
from __future__ import annotations

import os
import re
import unicodedata

# ── knobs ───────────────────────────────────────────────────────────────────────────────────────
# Excerpt sizing. The floor exists because DeBERTa needs enough context to judge entailment at all;
# the ceiling is NLI_MAX_CHARS (400) — a longer premise is silently truncated by the verifier, which
# would mean grounding a claim against a passage the model never saw the end of.
EXCERPT_MIN_CHARS = int(os.environ.get("INITIATIVE_DOC_EXCERPT_MIN", "80"))
EXCERPT_MAX_CHARS = int(os.environ.get("INITIATIVE_DOC_EXCERPT_MAX", "400"))
# Excerpts kept PER DOCUMENT and in TOTAL. The total cap bounds the NLI batch and the LLM prompt.
EXCERPTS_PER_DOC = int(os.environ.get("INITIATIVE_DOC_EXCERPTS_PER_DOC", "120"))
EXCERPTS_TOTAL = int(os.environ.get("INITIATIVE_DOC_EXCERPTS_TOTAL", "400"))
# How much document text the reasoning model reads. Generous — this is the whole point of the
# feature — but bounded so a 40-file drop can't build an unbounded prompt.
LLM_CHARS_PER_DOC = int(os.environ.get("INITIATIVE_DOC_LLM_CHARS_PER_DOC", "24000"))
LLM_CHARS_TOTAL = int(os.environ.get("INITIATIVE_DOC_LLM_CHARS_TOTAL", "90000"))
MAX_HYPOTHESES = int(os.environ.get("INITIATIVE_DOC_MAX_HYPOTHESES", "5"))
# GENEROUS ON PURPOSE. `llm_core._fireworks_effort` RAISES every non-'none' effort to MAX for product
# calls, and `call_llm` REJECTS a completion that ran out of budget mid-reasoning (finish=='length'
# with no reasoning field) — so an undersized max_tokens here does not degrade the answer, it fails
# EVERY model in the chain and returns nothing. Reading several documents and deriving hypotheses is
# the most reasoning-heavy call in the product; 24k leaves room for max reasoning AND the JSON.
# (CLAUDE.md §0bc: "a 400-token budget for a model that must think" — the same trap.)
LLM_MAX_TOKENS = int(os.environ.get("INITIATIVE_DOC_LLM_MAX_TOKENS", "24000"))
LLM_TIMEOUT = int(os.environ.get("INITIATIVE_DOC_LLM_TIMEOUT", "240"))
LLM_REASONING = os.environ.get("INITIATIVE_DOC_LLM_REASONING", "medium")
# Entailment at or above this counts a claim as grounded. Deliberately the codebase's OWN calibrated
# answer-gate constant (brain.config.ANSWER_NLI_ENTAIL_MIN = 0.5), not a number invented here: the
# thresholds were re-derived against this exact pair encoding on 400 real triples (§0az), and what we
# check is an answer-shaped claim against its cited source, which is precisely what that gate governs.
#
# MEASURED behaviour of this gate on real document evidence (why the granularity below matters):
# true per-quote claims scored 0.298 / 0.995 / 0.996 while invented, overreaching, contradictory and
# unrelated claims scored 0.000-0.002. So false NEGATIVES are possible (a claim that infers slightly
# beyond its quote) and false POSITIVES essentially are not — the error runs in the safe direction,
# understating confidence rather than manufacturing it.
ENTAIL_MIN = float(os.environ.get("INITIATIVE_DOC_ENTAIL_MIN", "0.5"))
# The integration slug every document signal carries. Not one of the 18 connected integrations —
# the same deliberate exception `web_scrape` is (see frontend/lib/integrationLogos.js).
DOC_INTEGRATION = "document"

# Confidence can never exceed this from documents alone. See the contract note (4) above.
CONFIDENCE_CAP = "medium"


# ── text → excerpts ─────────────────────────────────────────────────────────────────────────────
def _norm_ws(s):
    return re.sub(r"[ \t ]+", " ", str(s or "")).strip()


def _fold(s):
    """Aggressive fold for QUOTE MATCHING only — never for display.

    A model re-typing a sentence it read will regularly differ from the file in ways that carry no
    meaning: the extractor emits a curly quote where the model writes a straight one, a PDF breaks a
    line mid-sentence, an em dash becomes a hyphen. Matching on the raw strings would reject those as
    "not in the document" and throw away real evidence, which is the opposite of what the grounding
    lock is for. So both sides are folded to NFKC, lowercased, stripped of every non-alphanumeric
    character and re-joined. What survives is the actual word sequence — which is the thing that has
    to be present for the quote to be honest.
    """
    s = unicodedata.normalize("NFKC", str(s or "")).lower()
    return re.sub(r"[^a-z0-9]+", "", s)


def _split_passages(text):
    """Document text → ordered passages, on blank lines first and sentences second.

    Blank-line splitting matches how `initiatives.files.markdown_to_blocks` reads the same text, so
    an excerpt lines up with a block the user can actually see on the file's page. A paragraph longer
    than EXCERPT_MAX_CHARS is then split on sentence boundaries rather than mid-word, because a
    premise that stops mid-clause is not a claim anything can be checked against.
    """
    text = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    out = []
    for para in re.split(r"\n\s*\n+", text):
        para = _norm_ws(para.replace("\n", " "))
        if not para:
            continue
        if len(para) <= EXCERPT_MAX_CHARS:
            out.append(para)
            continue
        buf = ""
        for sent in re.split(r"(?<=[.!?])\s+", para):
            sent = sent.strip()
            if not sent:
                continue
            if len(sent) > EXCERPT_MAX_CHARS:          # one runaway sentence (a table row, a log line)
                if buf:
                    out.append(buf); buf = ""
                for i in range(0, len(sent), EXCERPT_MAX_CHARS):
                    out.append(sent[i:i + EXCERPT_MAX_CHARS])
                continue
            if len(buf) + len(sent) + 1 > EXCERPT_MAX_CHARS:
                out.append(buf); buf = sent
            else:
                buf = f"{buf} {sent}".strip()
        if buf:
            out.append(buf)
    return out


def _doc_slug(name, idx):
    s = re.sub(r"[^a-z0-9]+", "_", str(name or "").lower()).strip("_")[:32]
    return s or f"doc{idx + 1}"


def build_excerpts(documents):
    """[{name,text,ext}] → ordered excerpt records, each an addressable piece of evidence.

    An excerpt id is `doc_<slug>_<n>`. It is NOT a KG node id and is never looked up in the graph —
    `store.derive_identify` reads inline `label`/`integration`/`stream` straight off a subgraph node
    of `type: "signal"` and only falls through to `_kg_signal_meta` when that list is EMPTY, so
    document signals flow through the Identify substrate without ever touching the KG.

    Short passages are dropped: below EXCERPT_MIN_CHARS a "passage" is a heading, a page number or a
    table cell, which cannot support a claim and would only dilute the grounding rate.
    """
    excerpts, total = [], 0
    for di, d in enumerate(documents or []):
        if not isinstance(d, dict):
            continue
        name = str(d.get("name") or f"document {di + 1}")[:160]
        slug = _doc_slug(name, di)
        kept = 0
        for p in _split_passages(d.get("text")):
            if total >= EXCERPTS_TOTAL or kept >= EXCERPTS_PER_DOC:
                break
            if len(p) < EXCERPT_MIN_CHARS:
                continue
            kept += 1
            total += 1
            excerpts.append({
                "id": f"doc_{slug}_{kept}",
                "doc": name,
                "doc_index": di,
                "index": kept,
                "text": p[:EXCERPT_MAX_CHARS],
            })
        if total >= EXCERPTS_TOTAL:
            break
    return excerpts


def _locate_quote(quote, excerpts, by_fold):
    """Find the excerpt a model-supplied quote genuinely came from, or None.

    THIS FUNCTION IS THE GROUNDING LOCK. Returning None is a correct and expected outcome — it means
    the model produced a sentence the documents do not contain, and the caller drops that citation.

    Three passes, strictest first:
      1. exact folded containment (the quote's word sequence appears inside an excerpt);
      2. the reverse (a short excerpt sits inside a longer quote the model stitched together);
      3. a long common-prefix match, which catches a quote the model truncated with an ellipsis.
    A quote shorter than 24 folded characters is refused outright: "the checkout fails" appears in
    half a corpus, so accepting it would let a generic fragment vouch for any claim at all.
    """
    qf = _fold(quote)
    if len(qf) < 24:
        return None
    hit = by_fold.get(qf)
    if hit is not None:
        return hit
    for ex in excerpts:
        ef = ex["_fold"]
        if qf in ef or (len(ef) >= 24 and ef in qf):
            return ex
    # truncated / re-wrapped quote: require a long shared head so this stays a match, not a guess
    head = qf[:64]
    if len(head) >= 40:
        for ex in excerpts:
            if head in ex["_fold"]:
                return ex
    return None


# ── the reasoning pass ──────────────────────────────────────────────────────────────────────────
_SYSTEM = """You are a senior product manager and staff engineer. You are given the FULL TEXT of the documents a PM has attached, and the initiative they want to create. Study the documents and produce a root-cause analysis of the problem THOSE DOCUMENTS describe.

You are working ONLY from these documents. You have no telemetry, no dashboards, and no knowledge graph. Every claim you make must be traceable to a sentence that is actually written in one of them.

For each hypothesis you MUST supply `evidence`: a list of items, each with TWO fields.

  "quote"    — a VERBATIM passage copied EXACTLY, character for character, from a document. Do not paraphrase, tidy, shorten, translate or merge it. One continuous passage of at least 15 words that a reader could find in the file. A quote that cannot be found in the documents is discarded and its hypothesis loses that support, so copying accurately is more useful to you than writing well.

  "supports" — ONE sentence stating what THAT QUOTE ITSELF establishes. Stay inside the quote: restate what it says in plain words, keeping its specifics (the version, the error name, the numbers, the direction of any change). Do NOT reach beyond it, do not combine it with another passage, and do not state the conclusion it merely points toward. This sentence is checked automatically against its own quote, so a sentence that adds anything the quote does not say will be marked unverified.

If the documents do not actually explain the problem, say so: return fewer hypotheses, or an empty list, and set `root_cause` to "". Reporting that the documents are inconclusive is a correct, valuable answer. Inventing a plausible cause is not.

Return ONLY JSON:
{
  "root_cause": "one sentence naming what the documents indicate is causing the problem, or \\"\\" if they do not say",
  "summary": "2-4 sentences summarising what the documents establish about this problem",
  "hypotheses": [
    {
      "statement": "one sentence, a specific testable explanation",
      "assessment": "likely" | "possible" | "ruled_out",
      "rationale": "why the documents support or weaken this, in one or two sentences",
      "mechanism": ["ordered causal steps, 3-6 of them, each naming the concrete thing (a version, an error, a service, a number) the documents mention"],
      "evidence": [
        {"quote": "a verbatim passage from a document", "supports": "one sentence saying what that passage establishes"}
      ]
    }
  ]
}
Give 2 to 5 hypotheses, STRONGEST first. Use "ruled_out" only when a document explicitly rules something out."""


def _documents_prompt(documents, title):
    parts = [f"Initiative the PM is creating: {title or '(untitled)'}", ""]
    budget = LLM_CHARS_TOTAL
    for i, d in enumerate(documents or []):
        if budget <= 0:
            parts.append(f"[{len(documents) - i} further document(s) omitted — prompt budget reached]")
            break
        name = str(d.get("name") or f"document {i + 1}")
        body = _norm_ws(str(d.get("text") or "").replace("\n", "\n"))
        take = min(LLM_CHARS_PER_DOC, budget)
        clipped = body[:take]
        budget -= len(clipped)
        # The truncation is DECLARED. A model told it has the whole file when it has 24k of 200k will
        # confidently report that something "is never mentioned" — the same silent-truncation failure
        # CLAUDE.md §0h calls out for evidence receipts.
        tail = "" if len(body) <= take else f"\n[... {len(body) - take} more characters of this document not shown ...]"
        parts.append(f"=== DOCUMENT {i + 1}: {name} ===\n{clipped}{tail}\n")
    return "\n".join(parts)


def _llm(messages, llm_fn):
    """One product-chain call. `llm_fn` is the injection seam the verification gate uses to run the
    whole synthesizer deterministically with no network.

    NO `json_mode`. Every sibling generator in server.py (`_generate_problem_statement`,
    `_generate_default_solutions`) asks for JSON in the prompt and parses with the tolerant
    `_parse_json_obj`; `response_format` changes provider behaviour and none of them set it. Matching
    the convention keeps this call on exactly the paths the rest of the product already exercises.
    """
    if llm_fn is not None:
        return llm_fn(messages, max_tokens=LLM_MAX_TOKENS, reasoning_effort=LLM_REASONING,
                      seed=7, timeout=LLM_TIMEOUT)
    from brain import llm_core
    return llm_core.call_llm_with_fallback(
        messages, max_tokens=LLM_MAX_TOKENS, reasoning_effort=LLM_REASONING, seed=7,
        timeout=LLM_TIMEOUT)


def _parse_json_obj(s):
    """Strip fences, take the first {...}, load. Mirrors server._parse_json_obj (kept local so this
    module has no server import)."""
    import json
    s = (s or "").strip()
    if not s:
        return None
    s = re.sub(r"^```[a-zA-Z]*\s*", "", s).strip().rstrip("`").strip()
    m = re.search(r"\{.*\}", s, re.S)
    if m:
        s = m.group(0)
    try:
        d = json.loads(s)
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def analyze_documents(documents, title, llm_fn=None):
    """One reasoning call over the documents → the raw (ungrounded) analysis dict. Never raises."""
    if not documents:
        return {}
    try:
        out = _llm([{"role": "system", "content": _SYSTEM},
                    {"role": "user", "content": _documents_prompt(documents, title)}], llm_fn)
    except Exception as e:                                            # noqa: BLE001
        print("[from_docs] document analysis LLM call failed:", e)
        return {}
    d = _parse_json_obj(out)
    return d if isinstance(d, dict) else {}


# ── grounding ───────────────────────────────────────────────────────────────────────────────────
def _entailment(pairs):
    """Real DeBERTa-NLI entailment for [(premise, hypothesis)], or None when the model is
    unavailable.

    None is NOT zero and the difference is the whole point: zero would mean "we checked and nothing
    was entailed", which would be a fabricated measurement. None means "we could not check", and the
    caller ships `pass_rate: None` so `_derive`/`_conf_pct_for` fall back to the label alone instead
    of to `_build_validate_confidence`'s invented 0.7.
    """
    if not pairs:
        return []
    try:
        from brain import verifier
        return verifier.entailment_scores(pairs)
    except Exception as e:                                            # noqa: BLE001
        print("[from_docs] NLI verifier unavailable (grounding reported as unchecked):", e)
        return None


def _confidence_for(pass_rate, entailed, n_docs, checked=0, unchecked=False):
    """The honest confidence label + the reason string the UI shows.

    Capped at CONFIDENCE_CAP by construction — see contract note (4). The bands map onto
    `store._CONF_BAND`, so "medium" renders in the 55-76% range and can never read as "high".

    ORDER MATTERS AND IS THE BUG THIS DOCSTRING EXISTS FOR. "We could not check" must be tested
    BEFORE "nothing was entailed", because when the verifier is unavailable every `entailed` flag
    is None and the entailed COUNT is therefore 0 — identical to a genuine no-support verdict. Put
    the `not entailed` test first (as this originally did) and a DeBERTa load failure tells the PM
    "no claim was verifiably entailed by a passage in your documents", which is a false statement
    about their files produced by a check that never ran. The §0au meta-tensor race makes that
    load failure a real, observed event, not a hypothetical.

    ...AND `unchecked` IS A PARAMETER BECAUSE IT COULD NOT BE INFERRED — the "why does a new
    initiative start at 45%?" bug. The caller computes
    `pass_rate = round(entailed / checked, 2) if checked else None`, so `pass_rate is None` and
    `checked == 0` are THE SAME PREDICATE. Testing `pass_rate is None` first therefore made the
    `not checked` branch below permanently DEAD, and collapsed two genuinely different outcomes
    into one:

      · the verifier could not RUN (no model)                      → nothing is known
      · the verifier ran and no cited quote could be located        → "nothing to verify", a finding

    Both returned "low", and a label is not free: with no pass-rate `store._conf_pct_for` maps the
    label through `_CONF_PCT`, and `_CONF_PCT["low"]` is the constant **45**. So a check that never
    happened was published as a 45% arc meter — a precise-looking number standing in for a
    measurement that does not exist, which is the exact fabrication this module is built to prevent.
    (The flat 45 is also the TELL: given any REAL pass-rate, `_conf_pct_for` takes its band-mapping
    branch instead and a "low" verdict lands somewhere in 34-52. Exactly 45 is only reachable with
    no pass-rate at all.)

    The LABEL deliberately stays "low" when the model was unavailable — it is genuinely held low
    until the check runs, and the label's truthiness is what the UI's Assessed/Not-assessed filter
    reads. It is the PERCENTAGE that must be absent, and that is enforced by the caller: the result
    carries `confidence_measured`, and the build refuses to write a `confidence_pct` without it.
    """
    if unchecked:
        return "low", ("The grounding model was unavailable, so these claims could not be checked "
                       "against the documents. Confidence is held low until they are — this is not "
                       "a finding about your files, it is a missing check.")
    if not checked:
        return "none", ("No hypothesis cited a passage that could be found in the attached "
                        "documents, so there was nothing to verify.")
    if not entailed:
        return "none", ("No claim in the analysis was verifiably entailed by a passage in the "
                        "attached documents, so there is nothing here to be confident about.")
    if pass_rate >= ENTAIL_MIN:
        return CONFIDENCE_CAP, (
            f"{int(round(pass_rate * 100))}% of the analysis's claims were verified as entailed by "
            f"the passages they cite, across {n_docs} attached document(s). Capped at medium: "
            "documents state what a team believes, and nothing outside them corroborates it yet.")
    return "low", (
        f"Only {int(round(pass_rate * 100))}% of the analysis's claims were entailed by the "
        "passages they cite, so the documents support this weakly.")


# ── the synthesized result ──────────────────────────────────────────────────────────────────────
def build_result(documents, title, llm_fn=None, analysis=None):
    """documents + the PM's title → an INVESTIGATION-SHAPED result dict, grounded in the documents.

    The returned dict carries the substance keys every existing build helper reads (`hypotheses`,
    `evidence_chain`, `ref_to_id`, `facts`, `subgraph`, `grounding`, `stats`, `confidence`), plus
    `source_kind: "documents"` — the discriminator the background build and the watchdog use to tell
    a document build from an investigation build.

    NOTE it never returns None. A document set the model could make nothing of still yields a valid
    result with an empty hypothesis list, `confidence: "none"` and a stated reason — an initiative
    that honestly says "these files did not explain the problem" is the correct output, and is very
    different from a crash.
    """
    documents = [d for d in (documents or []) if isinstance(d, dict) and (d.get("text") or "").strip()]
    title = str(title or "").strip()
    excerpts = build_excerpts(documents)
    for ex in excerpts:
        ex["_fold"] = _fold(ex["text"])
    by_fold = {ex["_fold"]: ex for ex in excerpts}

    raw = analysis if isinstance(analysis, dict) else analyze_documents(documents, title, llm_fn)
    root_cause = _norm_ws(raw.get("root_cause"))[:600]
    summary = _norm_ws(raw.get("summary"))[:1200]

    # ── resolve every quote to a real excerpt; drop what we cannot find ─────────────────────────
    # `ref_to_id` is the CLOSED VOCABULARY the rest of the product cites through: server's
    # `_freeze_evidence_catalog` and the read path's citation filter only honour refs that appear
    # here, so a ref minted for a quote we could not locate would be stripped downstream anyway.
    # Dropping it at the source keeps the counts (`evidence_for_n`) truthful too.
    ref_to_id, facts, ref_of_excerpt = {}, [], {}
    dropped_quotes = 0

    def _ref_for(ex):
        if ex["id"] in ref_of_excerpt:
            return ref_of_excerpt[ex["id"]]
        ref = f"F{len(ref_to_id) + 1}"
        ref_of_excerpt[ex["id"]] = ref
        ref_to_id[ref] = ex["id"]
        facts.append({"ref": ref, "id": ex["id"], "quote": ex["text"],
                      "label": ex["text"][:120], "source": ex["doc"], "time": ""})
        return ref

    hyps = []
    # (hypothesis id, ref) → the per-quote claim THAT hypothesis makes about THAT passage.
    # KEYED ON THE PAIR, NOT THE REF ALONE. Two hypotheses can cite the same passage — `_ref_for`
    # deliberately reuses one ref per excerpt so the citation vocabulary stays closed — and each
    # makes its own claim about it. Keying on the ref alone let the LAST hypothesis's claim
    # overwrite the others', so a well-supported hypothesis was scored against a DIFFERENT
    # hypothesis's overreaching sentence and marked unverified for someone else's mistake.
    claim_of = {}
    for i, h in enumerate((raw.get("hypotheses") or [])[:MAX_HYPOTHESES]):
        if not isinstance(h, dict):
            continue
        stmt = _norm_ws(h.get("statement"))
        if not stmt:
            continue
        refs, seen_ex = [], set()
        for item in (h.get("evidence") or []):
            # Accept the bare-string shape too: a model that ignores the schema and returns a plain
            # quote still gets its evidence grounded, it just has no per-quote claim to check (the
            # hypothesis statement is used, which is the weaker check — see `_entailment`'s note).
            if isinstance(item, dict):
                q, supports = item.get("quote"), _norm_ws(item.get("supports"))
            else:
                q, supports = item, ""
            ex = _locate_quote(q, excerpts, by_fold)
            if ex is None:
                dropped_quotes += 1
                continue
            if ex["id"] in seen_ex:
                continue
            seen_ex.add(ex["id"])
            ref = _ref_for(ex)
            claim_of[(f"H{i + 1}", ref)] = supports[:320] or stmt[:320]
            refs.append(ref)
        mech = h.get("mechanism")
        if isinstance(mech, str):
            mech = [mech]
        hyps.append({
            "id": f"H{i + 1}",
            "statement": stmt[:600],
            "assessment": (str(h.get("assessment") or "").lower()
                           if str(h.get("assessment") or "").lower() in ("likely", "possible", "ruled_out")
                           else "possible"),
            "rationale": _norm_ws(h.get("rationale"))[:600],
            "mechanism": [_norm_ws(s)[:280] for s in (mech or []) if _norm_ws(s)][:8],
            "evidence_for": refs,
            "evidence_against": [],
            "origin": "investigation",
        })

    # ── the NLI gate: does each cited passage ACTUALLY say what it is claimed to say? ───────────
    # Exactly the R11 shape (brain/read/synthesize.py::_nli_gate_chain): one batched pass over
    # (premise, claim) pairs, pass_rate = entailed/checked.
    #
    # GRANULARITY IS THE WHOLE BALLGAME, AND IT WAS MEASURED. The obvious thing — check the
    # HYPOTHESIS STATEMENT against the quote — does not work, because a hypothesis is a synthesis
    # ACROSS evidence and entailment asks whether the premise literally contains the claim. On real
    # data a correctly-supported hypothesis scored 0.003 while a FABRICATED one scored 0.006: the
    # gate could not tell them apart at all, so a confidence derived from it would have been noise
    # presented as a measurement. (This codebase documents the underlying fact three times —
    # "DeBERTa-MNLI scores correct free prose near 0" — and the read path only survives it via a
    # STRUCTURAL override that telemetry provides and a document set cannot.)
    #
    # So what is checked is the PER-QUOTE claim: one sentence saying what THAT passage establishes,
    # which is a near-paraphrase task — the thing NLI is actually good at. Re-measured on the same
    # data: true claims 0.298 / 0.995 / 0.996, invented-overreaching-contradictory-unrelated claims
    # 0.000-0.002. That is a real gate.
    pairs, pair_meta = [], []
    for h in hyps:
        for ref in h["evidence_for"]:
            ex_id = ref_to_id.get(ref)
            ex = next((e for e in excerpts if e["id"] == ex_id), None)
            if ex is None:
                continue
            pairs.append((ex["text"], claim_of.get((h["id"], ref)) or h["statement"]))
            pair_meta.append((h, ref, ex))

    scores = _entailment(pairs)
    checked = 0 if scores is None else len(pairs)
    evidence_chain, grounded_ex = [], set()
    for i, (h, ref, ex) in enumerate(pair_meta):
        sc = None if scores is None else round(float(scores[i]), 3)
        ok = None if sc is None else bool(sc >= ENTAIL_MIN)
        if ok:
            grounded_ex.add(ex["id"])
        evidence_chain.append({
            "cite": ref, "node_id": ex["id"],
            # the claim this row asserts — what the passage establishes, which is what was checked
            "claim": (claim_of.get((h["id"], ref)) or h["statement"])[:320],
            "hypothesis": h["id"],
            "quote": ex["text"],
            "source": ex["doc"],
            "entailed": ok, "nli_score": sc, "timestamp": "",
        })
    entailed = sum(1 for c in evidence_chain if c["entailed"] is True)
    pass_rate = round(entailed / checked, 2) if checked else None
    # `scores is None` is the ONLY place the verifier's availability is still knowable — `checked`
    # collapses "the model could not run" and "there was nothing to check" into the same 0. Pass it
    # explicitly rather than letting `_confidence_for` re-derive it from `pass_rate`, which is what
    # made the two indistinguishable and published an unmeasured 45%.
    confidence, confidence_reason = _confidence_for(
        pass_rate, entailed, len(documents), checked, unchecked=(scores is None))

    # ── the subgraph: real signals, NO invented edges ───────────────────────────────────────────
    # `derive_identify` consumes these inline (label/integration/stream) without a KG lookup, which
    # is what lets a document excerpt be an Identify signal. `edges` stays empty on purpose — see
    # contract note (5); the confidence rubric scores graph connectivity from it.
    #
    # ONLY THE CITED PASSAGES ARE SIGNALS. Emitting every excerpt here inflates the count the whole
    # product reads as "how much evidence is behind this": `finish_build` sets `signals` from
    # `signals_total`, and `store._derive` turns >=150 into impact "high" — so a 200-paragraph PRD
    # with four verified quotes would be born HIGH IMPACT reading "Signals 200". A paragraph the
    # model read but did not rely on is context, not evidence; the count of everything read is
    # reported separately as `stats.candidates` and in `doc_stats.excerpts`, where it is honest.
    cited = [ex for ex in excerpts if ex["id"] in ref_of_excerpt]
    nodes = [{"id": ex["id"], "type": "signal", "label": ex["text"][:160],
              "integration": DOC_INTEGRATION, "stream": ex["doc"][:60],
              "outcome": "", "time": "", "quote": ex["text"]}
             for ex in cited]

    primary = ""
    for h in hyps:
        if h["assessment"] != "ruled_out":
            primary = h["id"]
            break

    answer = summary or root_cause
    result = {
        # identity — `_derive` builds the initiative name from root_cause or query
        "query": title,
        "root_cause": root_cause,
        "answer": answer,
        # grounding + confidence (REAL numbers, or an explicit None — never a default)
        "confidence": confidence,
        "confidence_reason": confidence_reason,
        # DID A GROUNDING CHECK ACTUALLY RUN? The label alone cannot say: "low" is returned both for
        # a measured weak pass-rate and for a verifier that never loaded. Consumers gate the
        # PERCENTAGE on this — a label may be held low on no evidence, but a number may not be
        # published without a measurement behind it. (`grounding.method` encodes the same fact; this
        # is the named form the write path reads.)
        "confidence_measured": scores is not None,
        "grounding": {"checked": checked, "entailed": entailed, "pass_rate": pass_rate,
                      "method": "documents_nli" if scores is not None else "documents_unchecked"},
        # the evidence ledger
        "hypotheses": hyps,
        "primary": primary,
        "evidence_chain": evidence_chain,
        "ref_to_id": ref_to_id,
        "facts": facts,
        "subgraph": {"nodes": nodes, "edges": []},
        # `stats.survivors` backs the "internal corroboration" factor. The honest analogue of a jury
        # survivor is an excerpt that was independently judged to entail a claim — so that is exactly
        # what this counts, not the raw excerpt total. `candidates` is everything READ, which is the
        # denominator, and is deliberately NOT what drives the signal count (see the `cited` note).
        "stats": {"survivors": len(grounded_ex), "candidates": len(cited)},
        "read_stats": {"excerpts_read": len(excerpts)},
        "timeline": [],
        # NO `events` key. There is no telemetry behind a document, so the "outcome signal" factor
        # scores 0 and `_derive` reads signals from the evidence chain instead of inventing a total.
        "source_kind": "documents",
        "documents": [{"name": str(d.get("name") or "")[:160], "chars": len(str(d.get("text") or "")),
                       "ext": str(d.get("ext") or "")[:12]} for d in documents],
        "doc_stats": {"documents": len(documents), "excerpts": len(excerpts),
                      "quotes_dropped": dropped_quotes, "grounded_excerpts": len(grounded_ex)},
    }
    return result
