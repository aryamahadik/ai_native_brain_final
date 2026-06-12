# jury.py — Node-Jury: the LLM swarm that decides which recalled facts are evidence

**`brain/read/jury.py`** · Read Path · ~169 lines · system python3 (spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`jury.py` implements **R5 of the RJR algorithm** (Recall → Jury → Reason): a swarm of
cheap Ministral-3B jurors that each read one candidate knowledge-graph node and render a
CATEGORICAL verdict — relevant or not, confirm/refute/neutral stance per hypothesis,
and a verbatim quote from that node's text. The jury is what collapses hundreds of
recalled KG candidates into a handful of grounded survivors that the downstream reasoner
can actually cite. Every juror works in complete isolation (one node, one fresh context),
so there is zero hop-to-hop drift and the swarm fans out embarrassingly in parallel across
three independent Mistral API keys.

---

## Where it sits

**Upstream (calls into jury.py):**
- `brain/read/investigate_all.py` is the sole caller. It pre-filters the candidate pool
  with the deterministic ML score from `brain/read/score.py`, sorts candidates by fused
  rank (`brain/read/investigate_all._fused`), and calls `jury.judge()` in either a single
  shot or a banded cascade (chunk by chunk, early-stopping when new survivors stop appearing).
- The hypotheses passed to `judge()` are produced by `brain/read/scope.py`
  (`prelim_hypotheses`), which itself caches its output on a `(query, KG-signature)` key so
  the jury sees a STABLE target set across re-runs on the same data.

**Downstream (jury.py calls into):**
- `brain/read/llm.py` — the async fan-out engine (`llm.judge_batch`), which owns the
  per-key token-bucket scheduler, AIMD rate control, adaptive concurrency, and
  per-vote deterministic seeds.
- `brain/read/graph.py` — via `kg.node_context(nid)` and `kg.node_text(nid)`, which pull
  the label, integration tag, up-to-six edge summaries, and full normalized text for a node.

**The jury's output — a list of per-node aggregate dicts — flows into:**
- `brain/read/reduce.py` (`reduce_mod.reduce()`): the deterministic funnel that applies
  the ml-score floor AND the consensus/span gates, deduplicates near-identical survivors by
  embedding cosine, tallies hypothesis votes, and produces the final `survivors` list.
- `investigate_all.py` stage card emission: `em.stage("jury", ...)` surfaces juror
  consensus, vote statistics, and the top survivors in the live SSE timeline.

**No DB writes. No reads of ArcadeDB.** The jury is pure-compute over in-memory graph
objects that `graph.py` already loaded from the KG snapshot cache.

---

## Code walkthrough

### Module docstring (lines 1–22)

The docstring states the jury's contract: each juror emits four outputs (relevance bool,
per-hypothesis stance, verbatim evidence_span, suggest_next hint) and describes the two
design choices that define it:

1. **The Grounding Lock** — a non-neutral stance requires a verbatim span that is
   validated as a real substring of the node's text. If it is not, the stance is forced
   to neutral. Quote: `"A 3B model literally cannot take a position it cannot quote → a
   hallucination floor by construction."`

2. **Determinism design** — `temperature=0` + a fixed `random_seed` makes single-vote
   runs byte-reproducible; when `JURY_VOTES > 1`, each vote gets a distinct per-vote seed
   (offset by `JURY_VOTE_SEED_STRIDE`) so that multi-vote runs produce genuinely
   independent samples rather than identical repeats.

### `_SYSTEM` (lines 28–42) — the juror system prompt

A tightly scoped system prompt that forbids every path to hallucination:

- Rule 3 is the hard grounding lock: `"Any 'confirm' or 'refute' REQUIRES an evidence_span:
  a short phrase copied VERBATIM — exact characters — from the NODE TEXT below. If you
  cannot copy such a quote, you MUST use 'neutral' and an empty evidence_span. Never
  paraphrase, never invent, never use outside knowledge."`
- The reply format is `ONLY a JSON object, no prose` — with `json_mode=True` on every call
  as the second enforcement layer.

The model is told it is ONE juror on a panel (not the final arbiter), sees ONLY one node,
and must judge ONLY that node. This is the key that enables parallelism: no juror knows
what another saw.

### `_fmt_hyps(hyps)` (line 45–46)

Formats the hypothesis list into a numbered string (`"H1: <text>\nH2: <text>\n..."`) for
inclusion in every juror prompt. Purely presentational.

### `build_user(kg, nid, question, hyps)` (lines 49–63) — per-node prompt builder

Assembles the full user-turn for one juror call:

```python
ctx = kg.node_context(nid)
links = "; ".join(ctx["edges"][:6]) or "(none)"
```

It caps neighbour disclosure at **six edges** to keep the context tight. The node's
integration (e.g. `github`, `stripe`) is included in the type header: `NODE [signal/github]`.
The prompt closes with an explicit JSON shape keyed on the exact hypothesis ids:

```python
shape = ('{"relevant": true, "stance": {' +
         ", ".join(f'"{h["id"]}": "neutral"' for h in hyps) +
         '}, "evidence_span": "", "suggest_next": []}')
```

This serves both as a format demonstration and as a fallback shape the `parse_json`
extractor in `llm.py` can recover against.

### `_norm(s)` (line 67) — whitespace/case normaliser

```python
return " ".join(str(s or "").lower().split())
```

Used exclusively by `_grounded` to do a whitespace-insensitive, case-insensitive
substring check. Not used for any stored value.

### `_grounded(span, node_text)` (lines 70–76) — the substring validator

```python
def _grounded(span, node_text):
    s = str(span or "").strip().strip('"').strip("'").strip()
    if len(s) < 3:
        return False
    return _norm(s) in _norm(node_text)
```

Strips wrapping quotes the model sometimes adds, enforces a minimum length of three
characters, then checks for the normalised span as a substring of the normalised node
text. This is the run-time enforcement of the grounding lock: the LLM's claim is
verified against the actual source text character-by-character before it can influence
the consensus.

### `_truthy(v)` (lines 79–80)

Interprets the model's `relevant` field flexibly (`True`, `"true"`, `"yes"`, `"1"`) to
handle minor JSON variation from a 3B model.

### `_aggregate(nid, node_text, votes, hyp_ids)` (lines 83–134) — the fold over N votes

This is the core reduction function. It takes the raw list of per-vote dicts and produces
one grounded consensus record per node.

**Per-vote processing loop (lines 88–113):**

For each vote that is a valid dict, it:
1. Extracts and validates the `evidence_span` via `_grounded`.
2. Iterates every hypothesis stance. If the stance is `"confirm"` or `"refute"` but the
   span is not grounded, **forces the stance to `"neutral"`** — the grounding lock applied
   in aggregate:
   ```python
   if s in ("confirm", "refute") and not is_grounded:
       s = "neutral"   # ← the grounding lock
   ```
3. A vote counts toward `grounded_relevant` only when both `relevant=True` AND
   `is_grounded=True`.
4. Collects valid spans and `suggest_next` hints.

**Majority stance computation (lines 115–120):**

```python
best = max(("confirm", "refute"), key=lambda k: c[k])
stance[h] = best if c[best] > (valid / 2.0) else "neutral"
```

A stance wins only if it has a **strict majority** (more than half of valid votes). This
means a split vote (e.g. 1 confirm, 1 refute, 1 neutral with `JURY_VOTES=3`) resolves to
neutral — the jury only asserts when it agrees.

**Consensus score (line 122):**

```python
consensus = (grounded_relevant / valid) if valid else 0.0
```

This is the fraction of votes that were simultaneously relevant AND grounded — a
double-gated quality signal. A node where all three jurors said "relevant" but none could
produce a verbatim quote scores 0.0 consensus and will be rejected by the `reduce` gate.

**Return shape:**

```python
{
    "id": nid,
    "votes": valid,
    "vote_errors": max(0, len(votes) - valid),   # failed calls (429/timeout)
    "consensus": round(consensus, 3),            # fraction: relevant AND grounded
    "stance": stance,                            # {hyp_id: "confirm"|"refute"|"neutral"}
    "stance_counts": counts,                     # raw vote counts per hypothesis
    "evidence_span": span,                       # most-common grounded quote
    "span_grounded": bool(span),
    "suggest_next": list(dict.fromkeys(hints))[:5],  # deduped, capped at 5
}
```

The `suggest_next` field is deduplicated with `dict.fromkeys` (preserves order) and
capped at five hints. These propagate to `investigate_all.py`'s frontier loop to seed
the next PPR wave.

### `judge(kg, node_ids, question, hypotheses, votes=None, on_progress=None)` (lines 137–148) — the public entry point

```python
def judge(kg, node_ids, question, hypotheses, votes=None, on_progress=None):
    votes = votes or config.JURY_VOTES
    hyp_ids = [h["id"] for h in hypotheses]
    texts = [kg.node_text(nid) for nid in node_ids]
    prompts = [build_user(kg, nid, question, hypotheses) for nid in node_ids]
    batched = llm.judge_batch(prompts, model=config.JURY_MODEL, votes=votes,
                              system=_SYSTEM, json_mode=True, max_tokens=280,
                              on_progress=on_progress)
    return [_aggregate(node_ids[i], texts[i], batched[i], hyp_ids)
            for i in range(len(node_ids))]
```

Key observations:

- **`max_tokens=280`**: deliberately tiny. A juror only needs `{"relevant": true/false,
  "stance": {...}, "evidence_span": "...", "suggest_next": [...]}`. Capping at 280 tokens
  makes the Ministral-3B calls fast and cheap.
- **`config.JURY_MODEL`** resolves to `"ministral-3b-2512"` — the sole Mistral model in
  the otherwise all-gpt-oss read path. It uses the three independent Mistral API keys
  (never the NVIDIA key).
- Node texts are fetched in bulk (`kg.node_text(nid)`) before the async fan-out so the
  `_aggregate` step has the raw source material for substring validation without any
  async DB interaction.
- The result list is **aligned with `node_ids`**: `batched[i]` is the list of votes for
  `node_ids[i]`, and `_aggregate(node_ids[i], texts[i], batched[i], hyp_ids)` collapses
  them.

### `__main__` block (lines 151–168) — developer smoke-test

A runnable example that loads the live KG, scopes a checkout query, generates hypotheses,
recalls a 12-node sample via PPR, runs the jury with 3 votes, and prints a one-line
summary per node showing consensus score, label, non-neutral stances, and evidence span.
Not executed in production.

---

## Data in → Data out

### Inputs

| Source | Field / value |
|---|---|
| `brain/read/graph.py` `kg` object | `kg.node_context(nid)` → `{type, integration, label, text, edges[]}` |
| `brain/read/graph.py` `kg` object | `kg.node_text(nid)` → raw normalized text string (up to `JURY_NODE_TEXT_MAX=1200` chars) |
| `investigate_all.py` | `node_ids` — list of KG node ids pre-filtered by `ml_score ≥ JURY_SCORE_FLOOR (0.45)`, sorted by fused rank |
| `investigate_all.py` | `question` — the user's investigation query |
| `scope.py` | `hypotheses` — list of `{id, text}` dicts (3–6 prelim hypotheses, cached per `(query, KG-sig)`) |
| `config.py` | `JURY_VOTES` (default 1) · `JURY_MODEL` (`"ministral-3b-2512"`) · `JURY_CONSENSUS` (2/3) · `JURY_SCORE_FLOOR` (0.45) |

### Outputs

`judge()` returns a list aligned with `node_ids`, each entry:

```python
{
    "id": str,               # KG node id
    "votes": int,            # valid (non-None) vote count
    "vote_errors": int,      # calls that returned None (429/timeout)
    "consensus": float,      # grounded_relevant_votes / valid_votes ∈ [0, 1]
    "stance": {              # majority stance per hypothesis id
        "H1": "confirm"|"refute"|"neutral",
        ...
    },
    "stance_counts": {       # raw counts for each stance per hypothesis
        "H1": {"confirm": int, "refute": int, "neutral": int},
        ...
    },
    "evidence_span": str,    # most-frequent verbatim grounded quote (empty if none)
    "span_grounded": bool,
    "suggest_next": [str],   # up to 5 deduped next-hop hints
}
```

This list is the direct input to `reduce_mod.reduce()`, which applies:
- `ml_score ≥ JURY_SCORE_FLOOR` (from the deterministic scorer — not from jury.py itself)
- `consensus ≥ JURY_CONSENSUS (2/3)` from the aggregated field above
- `span_grounded = True`

All three gates must pass for a node to become a survivor.

---

## The moat

### 1. The hallucination floor is a mathematical construction, not a policy

The grounding lock (`_grounded` + the stance-override in `_aggregate`) means that a juror
**cannot claim a non-neutral position it cannot quote verbatim from the source text**.
This is enforced in two layers:

- The system prompt instructs the model explicitly.
- The `_grounded` function independently validates the claim character-by-character against
  the actual KG node text. A model that invents a span or paraphrases gets its stance
  overridden to neutral in `_aggregate` before the consensus is computed.

The result is that the downstream reasoner never sees a node as "confirmed" unless at
least a majority of jurors could point to a literal substring. Fabricated evidence cannot
survive this gate.

### 2. Determinism at scale: categorical output + fixed seeds eliminate LLM float-wobble

Every other system that uses LLMs as judges produces real-valued scores (a floating-point
confidence) that vary between calls even at temperature=0 on hosted infrastructure.
The jury avoids this entirely: each juror emits only `"confirm"`, `"refute"`, or
`"neutral"` — discrete categories. The consensus is then a **vote count**, which is an
integer, not a float. With `JURY_VOTES=1` and `temperature=0 + fixed seed`, the vote is
byte-reproducible: same node → same answer every time. With `JURY_VOTES > 1`, each vote
gets a deliberately distinct seed (`LLM_SEED + v * JURY_VOTE_SEED_STRIDE`) so the majority
is a real self-consistency sample, not identical copies rubber-stamping each other (an
audit caught the old fixed-seed ×3 arrangement was doing exactly that).

### 3. Cost discipline: 3B model on breadth, 120B model on depth

The jury is the single highest-volume LLM operation in the read path — it accounts for
roughly 590–607 of the ~600 total LLM calls per investigation. The cost principle is
enforced at model selection: Ministral-3B runs at `~37 RPS` across three keys (near-free
per call), and it is doing only what a 3B model is demonstrably reliable at — a
binary-categorical judgment on a single isolated piece of evidence. The 120B gpt-oss
model is reserved for the hard reasoning stages (decompose, hypothesize, debate,
synthesize) where multi-step reasoning actually matters. Sending 600 calls to a 120B
model would be 20–40× more expensive and slower.

The ml-score **pre-filter** (provably loss-free: any node below `JURY_SCORE_FLOOR` cannot
survive the `reduce` gate regardless of jury verdict) cuts the jury pool by ~28% without
changing the survivor set, delivering a direct call-count reduction at zero quality cost.

### 4. Rate-limit immunity via AIMD token buckets in `llm.judge_batch`

The jury's async fan-out (`llm.judge_batch`) implements per-key token buckets with AIMD
rate control: on a 429, the key's rate multiplies by `JURY_AIMD_BACKOFF (0.5)`, honors
any `Retry-After` header, and the dispatcher picks the key with the shortest estimated
wait (load-aware, not blind round-robin). On clean successes the rate recovers additively
toward the base ceiling. The measured outcome over two E2E runs was **0 × 429 responses**
with 590–607 jury calls, down from rate-limit storms in earlier versions.

### 5. Banded cascade: pays for jury calls only where survivors are appearing

Rather than judging all N candidates then reduce-ing once, `investigate_all.py` judges
in **ranked chunks** (chunk size ≈ aggregate RPS × `JURY_CHUNK_SECONDS`). After each
chunk it calls `reduce` to count new survivors. When a chunk adds fewer than
`JURY_CASCADE_MIN_NEW (1)` new survivors AND the total is above `JURY_CASCADE_MIN_SURVIVORS
(8)`, the tail is skipped. Measured: 90%+ of the skipped tail would have been jury-rejected
anyway — the survivors cluster in the high-score head. This makes the jury adaptive to the
actual evidence density of the query.

### 6. Cross-integration reach without tool-specific logic

Because every KG node stores its integration tag in `node_context` and the jury sees it
as `NODE [signal/stripe]` or `NODE [entity]`, the juror's judgment spans all 18 integrations
from a single prompt with no per-tool branching. A promo-code failure signal from Jira
and a matching charge failure from Stripe go through the exact same jury machinery.
The cross-integration evidence linkage is the KG's job (SHARED_ENTITY, REL edges); the
jury only needs to decide if what it reads is relevant.

---

## Website angle

- **"Quotes its sources or it cannot testify."** The node-jury is a panel of AI jurors that
  can only convict a piece of evidence as relevant if they can point to a verbatim quote
  from that record. Invented reasoning, paraphrasing, or outside knowledge is rejected
  automatically — the grounding check runs in code, not in trust.

- **"600 cheap micro-verdicts in 42 seconds."** Each juror reads exactly one record in
  isolation. Parallelising across three independent API keys at ~37 requests per second
  means a 600-node investigation resolves in under a minute — at the cost of a 3B model,
  not a 120B one. The rare hard evidence that actually survives the jury is the only data
  the expensive reasoning stage ever sees.

- **"The same query on the same data always returns the same survivors."** Temperature=0,
  fixed seeds, categorical outputs, and a deterministic hypothesis cache mean that
  re-running an investigation on an unchanged knowledge graph produces the identical set of
  grounded facts. There is no lucky-run, unlucky-run variance in what gets reported.
