# eval_harness.py — Determinism + golden-incident regression harness for the read path

**`brain/read/eval_harness.py`** · subsystem: Read Path · ~261 lines · runs in **system python3** (invoked explicitly via `python3 -m brain.read.eval_harness`; never auto-run by the pipeline or server)

---

## What it is

`eval_harness.py` is the machine-checkable proof that the read-path Investigator does not regress. It runs the full RJR pipeline on a fixed set of golden queries, extracts a **determinism-critical structural signature** of each result (route, confidence band, survivor node-id set, evidence chain, hypothesis assessments), and either freezes that signature as a baseline or diffs the current run against it. Prose answers are deliberately excluded from the signature because minor LLM wording variance is by design; only the structural properties that must not drift are compared. A second mode runs each query twice in the same process and asserts the signatures are identical, proving run-to-run stability. A third mode enforces "Phase 1 One-Brain" semantic consistency rules — catching cases where the generated answer contradicts its own internal evidence classification or cites a wrong number.

---

## Where it sits

**Upstream (what calls it):** invoked manually by a developer from the command line before and after a tuning change. There is no automated CI hook and no server endpoint — it is purely a developer tool. It is never called from `run_all.py`, `server.py`, or any other runtime module.

**Downstream (what it calls):** `investigate_all.run(query, stream=False)` — the full non-streaming entry point of the Investigator, which in turn runs R0 through R11 (router → decompose → scope/prelim → PPR recall → node jury → PCST bound → hypothesize → debate → synthesis → NLI gate). The `stream=False` path returns the final case-file dict rather than streaming SSE events.

**Baseline file:** `brain/read/golden_baseline.json` — a committed JSON file holding the frozen signatures for the three canonical checkout queries. Override path with `--baseline`.

**No DB writes:** the harness is pure read over `atmos_kg`. It makes paid LLM calls (one full investigation per query, roughly 45–60 s each).

---

## Code walkthrough

### Module-level constants and query set (lines 1–39)

The module docstring defines the four invocation modes and their semantics. The key design statement is explicit: "deliberately EXCLUDES the prose answer, which carries minor Mistral wording variance by design."

```python
_DEFAULT_BASELINE = Path(__file__).parent / "golden_baseline.json"
```

The baseline lives next to the source file so it travels with the code in version control.

```python
GOLDEN_QUERIES = [
    "why are checkouts dropping?",
    "what recent deploy could have caused checkout failures?",
    "who is impacted by the checkout issue and how many users?",
]
```

These three queries target the canonical checkout incident — the same incident used throughout the CLAUDE.md spec as the worked example. Each covers a different investigative angle (causal, deploy-attribution, impact scope) so a single regression run exercises route stability, confidence banding, and survivor recall across query types. The comment instructs adding "real past incidents with known root causes" to grow this from a determinism guard into a true accuracy regression suite.

---

### `signature(result)` — lines 42–68

This is the heart of the harness. It takes the case-file dict returned by `investigate_all.run` and extracts only the fields that MUST be stable across runs.

```python
def signature(result):
```

**What it includes:**

- `route` — the R0 router decision: `"investigation"`, `"lookup"`, or `"chat"`. A route flip is a hard regression (the model started treating a causal "why" as a data lookup).
- `confidence` — the calibrated confidence band from the NLI gate: `"high"`, `"medium"`, `"low"`, or `"none"`. Mapped to an ordinal in `_CONF_ORDER` for band-distance comparison downstream.
- `no_evidence` — boolean; `True` when the jury produced zero grounded survivors and the system gave an honest "I have no evidence" answer. A flip here (grounded → ungrounded or vice versa) is a hard regression.
- `topic_ids` — sorted list of topic node-ids that scoped the investigation. Stable because topic membership is deterministic post-KG-write.
- `survivor_node_ids` — sorted list of node-ids from `result["subgraph"]["nodes"]`. These are the jury survivors — KG nodes that passed the EmbeddingGemma cosine floor + ministral-3b consensus. Sorting before comparison removes ordering variance; the set itself is soft (informational overlap score).
- `evidence_node_ids` — sorted list of node-ids from `result["evidence_chain"]`. A subset of survivors that the synthesizer actually cited. Treated as soft.
- `hypotheses` — sorted list of `"H<n>:<assessment>"` strings (e.g. `"H1:likely"`, `"H3:ruled_out"`). The assessment labels come from the PM-vs-Engineer debate (R9) and the NLI gate (R11). Treated as soft (overlap score).
- `n_survivors` — the integer survivor count from `result["stats"]["survivors"]`. Used for the ratio gate (hard) and informational note (soft).

**What it excludes:** the prose `answer`, `synth_reasoning` (chain-of-thought), timeline text, and any other free-text fields. These carry minor Mistral wording variance that is not a regression.

```python
node_ids = sorted(str(n.get("id") or n.get("node_id"))
                  for n in (sub.get("nodes") or []) if isinstance(n, dict))
```

Both `"id"` and `"node_id"` keys are tried because different stages emit different field names; `str()` coerces to string for consistent comparison.

---

### `_run(query)` — lines 71–73

```python
def _run(query):
    return investigate_all.run(query, stream=False)
```

A thin wrapper that calls the non-streaming path. The `stream=False` flag tells `investigate_all` to accumulate the full result dict instead of yielding SSE events.

---

### `_diff(a, b)` — lines 76–82

```python
def _diff(a, b):
    out = {}
    for k in sorted(set(a) | set(b)):
        if a.get(k) != b.get(k):
            out[k] = {"baseline": a.get(k), "current": b.get(k)}
    return out
```

A simple field-by-field diff over the union of keys. Returns an empty dict when signatures are identical. Used for debugging but not in the main compare path (which uses `_compare` for its tolerant logic instead).

---

### Comparison constants — lines 85–87

```python
_SURV_RATIO = 2.0
_CONF_ORDER = {"high": 3, "medium": 2, "low": 1, "none": 0, None: 0}
```

- `_SURV_RATIO = 2.0` — survivor count may vary within `[baseline/2, baseline×2]` before it is a hard regression. This tolerates the known run-to-run survivor swing (documented as 14↔38 in CLAUDE.md §0l as the "prelim-hypothesis lottery") while still catching a collapse to zero or explosion to 10× baseline.
- `_CONF_ORDER` — maps confidence labels to an ordinal so "moved >1 band" can be checked numerically: high(3)→none(0) = distance 3 → hard fail; medium→low = distance 1 → soft note only.

---

### `_jaccard(a, b)` — lines 89–92

```python
def _jaccard(a, b):
    sa, sb = set(a), set(b)
    u = sa | sb
    return (len(sa & sb) / len(u)) if u else 1.0
```

Jaccard similarity between two id lists. Used to compute `surv_overlap` and `hyp_overlap` for the informational notes printed by `--check` and `--determinism`. A score of 1.0 means identical sets; 0.0 means disjoint. Returns 1.0 on two empty lists (vacuously identical). These scores are informational — they are printed but never drive a hard FAIL.

---

### `_compare(old, cur)` — lines 95–118

The tolerant regression comparator. This is the deliberate design decision: the pipeline runs on hosted LLMs at temp=0 which are not byte-deterministic (NVIDIA batches/rounds server-side; the prelim-hypothesis lottery amplifies it), so exact equality would produce constant false positives. The comparator instead separates hard gates from soft informational notes.

```python
def _compare(old, cur):
    """HARD (real regression) = route flip · no_evidence flip · confidence moving >1 band ·
    survivor-count collapse/explosion. SOFT (informational) = node-set & hypothesis overlap."""
```

**Hard gates (set `ok = False`):**

1. `old.get("route") != cur.get("route")` — route flip. A "why" question that now routes to lookup is a hard regression.
2. `bool(old.get("no_evidence")) != bool(cur.get("no_evidence"))` — evidence presence flip. The investigator should not oscillate between "I found evidence" and "I have nothing" on the same query.
3. `abs(_CONF_ORDER[old_conf] - _CONF_ORDER[cur_conf]) > 1` — confidence moved more than one band. Medium→low is soft; medium→none or high→low is hard.
4. `nc == 0 or nc > no * _SURV_RATIO or nc < no / _SURV_RATIO` — survivor count collapse (→0) or explosion (>2× baseline) or halving (<baseline/2). All three are hard.

**Soft informational notes (appended to `notes` but do not flip `ok`):**

- Confidence moved exactly 1 band: `conf~medium->low`
- Survivor count changed within the ratio: `n_surv 30->34`
- `surv_overlap=0.87` — Jaccard of survivor node-id sets
- `hyp_overlap=1.00` — Jaccard of hypothesis assessment strings

The function returns `(ok: bool, notes: list[str])`.

---

### `consistency_checks(result)` — lines 126–175

The Phase 1 "One Brain" semantic integrity checks. These are distinct from determinism: they check whether a single run's output is internally consistent, not whether two runs agree. Returns a list of failure strings; empty list = all pass.

The function only runs when `result["route"] == "investigation"` — chat and lookup routes are skipped.

**Check 1 — falsifier↔hypothesis consistency (lines 145–156):**

```python
pre_refs = sorted(r for r, c in classes.items() if c == "pre_trigger")
denial = _re.search(
    r"[^.\n]*pre.?trigger[^.\n]*\b(none (?:are present|exist)|no pre.?trigger)\b[^.\n]*",
    ans, _re.I) or _re.search(
    r"\b(none (?:are present|exist)|no [^.\n]{0,30}errors? (?:are present|exist))\b[^.\n]*pre.?trigger",
    ans, _re.I)
if denial and pre_refs:
    fails.append(f"FALSIFIER-CONSISTENCY: ...")
```

The regex catches two denial patterns: "no pre-trigger errors are present" appearing near the phrase "pre-trigger", and a standalone "none are present/exist" near "pre-trigger". The `case_file["ref_classes"]` dict holds the model's own per-cited-record classification (e.g. `{"sentry:abc": "pre_trigger"}`). If the answer denies pre-trigger errors while the model itself classified some cited records as `pre_trigger`, the check fires. This catches the specific failure mode from the 2026-06-09 issue report where the synthesizer contradicted its own timeline classification.

**Check 2 — narrow-number coverage (lines 159–169):**

```python
broad = str((vers[0] or {}).get("failure", ""))
narrow = str((errs[0] or {}).get("count", ""))
if broad and narrow and broad != narrow:
    if _re.search(rf"\b{_re.escape(broad)}\b", ans) and \
       not _re.search(rf"\b{_re.escape(narrow)}\b", ans):
        fails.append(f"NARROW-COVERAGE: ...")
```

When the `events` dict contains both a `version_breakdown[0].failure` count (broad — "183 failures on v2.2.1") and a `top_errors[0].count` (narrow — "62 PromoValidationErrors"), the answer must cite the specific named-error count. If it cites the broad version count without ever mentioning the narrow error count, the check fires. This prevents the answer from hiding the specific failure mode behind a more general cohort number. The check uses word-boundary regex (`\b`) so "62" does not match "162".

**Check 3 — verdict provenance (lines 172–174):**

```python
if cf and cf.get("verdict_source") == "hypothesis" and result.get("synth_reasoning"):
    fails.append("VERDICT-SOURCE: model narrative present but root_cause still came "
                 "from the pre-debate R8 statement")
```

The "One Brain" fix (CLAUDE.md §0d) moved the root-cause verdict from the pre-debate R8 hypothesis to the synthesizer's full narrative (trailer parse → narrative → R8-fallback). If `verdict_source == "hypothesis"` but `synth_reasoning` is non-empty (meaning the synthesizer ran and produced a narrative), the verdict is coming from the wrong place. This catches a regression in the `casefile.py` trailer-parse or narrative-extraction logic.

---

### `cmd_consistency(queries)` — lines 178–189

Runs `consistency_checks(_run(q))` for each query and prints `OK` or `FAIL` per query plus a final PASS/FAIL summary. Returns exit code 1 if any query fails, 0 otherwise.

---

### `cmd_capture(queries, path)` — lines 192–199

The baseline-freeze command. For each query: calls `_run`, extracts `signature`, stores to a dict keyed by query string. Writes the dict as formatted JSON to `path` (default `golden_baseline.json`). This is the "take a snapshot of current behavior" step before a change.

```python
path.write_text(json.dumps(base, indent=2, sort_keys=True))
```

`sort_keys=True` ensures the JSON file has stable diffs in version control regardless of dict insertion order.

---

### `cmd_check(queries, path)` — lines 202–220

The regression gate. Loads the baseline from `path`; for each query: runs the current code, extracts the signature, calls `_compare(baseline_sig, current_sig)`, prints a one-line result. Prints the tolerant gate description in the final summary line:

```
(tolerant: route+no_evidence+confidence-band+survivor-count are hard gates; node-set/hypothesis overlap is informational)
```

Queries not present in the baseline are skipped with a `NO BASELINE` note (graceful handling of newly added queries).

---

### `cmd_determinism(queries)` — lines 223–232

Runs each query TWICE in the same process invocation and compares the two signatures with `_compare`. Because the prelim-hypothesis cache is keyed on `(query, KG-sig)`, the second run hits the cache and uses identical hypotheses → identical jury input → identical survivors (on a stable KG). A `STABLE` result is the machine proof that the cache fix works. An `UNSTABLE` result means the non-prose structural properties are still nondeterministic — a bug worth diagnosing.

```python
ok, notes = _compare(signature(_run(q)), signature(_run(q)))
```

---

### `main()` — lines 235–261

Standard `argparse` CLI. Flags: `--capture`, `--check`, `--determinism`, `--consistency`. `--baseline` overrides the baseline path. `--queries` overrides the query set (takes `nargs="*"` so it accepts zero or more positional strings after the flag). When no mode flag is given, prints the module docstring (the built-in help).

```python
if args.capture:
    raise SystemExit(cmd_capture(queries, path))
```

Each command returns an integer exit code; `raise SystemExit(code)` propagates it to the shell so CI scripts can use `$?`.

---

## Data in → Data out

**Inputs:**

| Source | Field / value |
|---|---|
| `GOLDEN_QUERIES` constant (or `--queries` override) | list of natural-language query strings |
| `investigate_all.run(query, stream=False)` | full case-file dict: `route`, `confidence`, `no_evidence`, `subgraph.nodes[].id`, `evidence_chain[].node_id`, `hypotheses[].{id,assessment}`, `topics[].id`, `stats.survivors`, `case_file.{ref_classes,verdict_source}`, `events.{version_breakdown,top_errors}`, `answer`, `synth_reasoning` |
| `golden_baseline.json` | committed JSON: `{query_string: signature_dict}` for each frozen query |

**Outputs:**

| Output | Content |
|---|---|
| `golden_baseline.json` (written by `--capture`) | frozen structural signatures; `sort_keys=True` for stable VCS diffs |
| stdout (`--check`) | per-query `OK`/`FAIL` line with hard-gate and soft-metric notes; final PASS/FAIL count |
| stdout (`--determinism`) | per-query `stable`/`UNSTABLE` line; final PASS/FAIL |
| stdout (`--consistency`) | per-query `OK`/`FAIL` with the specific consistency rule that fired; final PASS/FAIL |
| process exit code | 0 = PASS, 1 = FAIL (usable in shell scripts / CI) |

**Signature shape (the in-memory intermediate):**

```python
{
  "route": "investigation",
  "confidence": "medium",
  "no_evidence": False,
  "topic_ids": ["<uuid>", ...],          # sorted
  "survivor_node_ids": ["<uuid>", ...],  # sorted
  "evidence_node_ids": ["<uuid>", ...],  # sorted
  "hypotheses": ["H1:likely", "H2:ruled_out", ...],  # sorted
  "n_survivors": 30
}
```

---

## The moat

**Tolerant-by-design regression gate against an inherently nondeterministic pipeline.** The hosted gpt-oss model driving prelim-hypothesis generation does not honor `seed` byte-identically (NVIDIA server-side batching/rounding); the jury anchors relevance to those hypotheses, so survivor sets churn 14↔38 on identical data. A naive exact-equality check would produce constant false positives and be useless as a gate. The harness instead separates structural invariants (route, evidence presence, confidence band, survivor-count order-of-magnitude) — which must be stable — from prose and node-set overlap — which are legitimately variable. This is the only correct design for an agentic pipeline that uses hosted LLMs.

**The consistency checks close specific hallucination failure modes at test time.** Check 1 catches the case where the answer contradicts its own timeline classification — the model says "no pre-trigger errors" while its own `ref_classes` marks cited records `pre_trigger`. Check 2 catches the failure to surface the specific named-error count when the answer hides it behind a broader cohort number. Check 3 enforces that the "One Brain" architectural fix (verdicts come from the synthesizer's full narrative, not the pre-debate R8 hypothesis) actually holds in the running code. These are not generic LLM guardrails — they are direct machine checks on the specific failure modes that were discovered and fixed during the 2026-06-09 six-agent review, now encoded so they can never silently regress.

**Flag-gated tuning with provable freeze.** The team's development workflow uses feature flags for new recall/jury/routing improvements. The harness makes "frozen" provable: `--capture` on the unflagged baseline, make the change, `--check` with the flag OFF must be PASS (exact structural equivalence on the non-prose dimensions), then flip the flag ON and `--check` again to see precisely what changed. Without this, a tuning change that accidentally re-routes a golden query from investigation to lookup could ship undetected.

**The `_SURV_RATIO = 2.0` constant encodes an explicit tolerance contract.** A survivor count that halves or doubles is a regression (the jury is drifting); a count that changes by ±30% within the ratio is expected LLM variance. This is a product decision made explicit in code rather than left to human inspection of numbers.

---

## Website angle

- **"Provably stable AI answers across deploys"** — the harness records a structural fingerprint of every investigation result (which topics it scoped, which evidence nodes it cited, what confidence it assigned), then machine-checks that fingerprint against every code change. When a tuning update ships, you can prove it did not re-route a known incident query or collapse the evidence set — the gate runs in under 3 minutes and exits non-zero if it does.
- **"Hallucination checks encoded as regression tests"** — the three Phase 1 consistency rules are specific failure modes that were caught, fixed, and then converted into automated checks. A competitor shipping a generic LLM answer layer cannot offer this: the rules are directly tied to the Investigator's internal evidence classification, verdict provenance chain, and measured event counts — not surface-level output filtering.
- **"The only eval that separates what must be stable from what may vary"** — by design, prose wording is excluded from the regression signature (LLM wording variance is acceptable) while route, evidence presence, confidence band, and survivor-count magnitude are hard gates. This is the correct distinction for a production agentic system, and it is what lets the team ship tuning improvements confidently without manual review of every answer.
