# Decide section — build spec (source of truth)

The Decide stage of an initiative. Mirrors how Validate→Hypotheses works (generate at creation,
persist, anchor, cache-don't-rerun), extended to SOLUTIONS with a signal-intake + dedup + classify
pipeline and a 4-level worth verdict. Built end-to-end: backend + ArcadeDB persistence + working
frontend with click-to-detail. NOTHING re-runs the LLM on every view — computed once, cached in DB,
re-derived only when inputs change (same pattern as `hypotheses_v` / Identify clusters).

## Phase 0 · initiative creation
- Investigation → initiative → auto-generate a set of DEFAULT SOLUTIONS (same engine path as
  hypotheses — strongest, most detailed fixes for the investigated issue). Grounded in the
  investigation; nothing fabricated.
- PM picks the STARTING one → that's the `current / selected` solution. The rest are `other` solutions.
- All solutions embedded into ONE vector space (small/fast embedding model — see Embeddings).

## Phase 1 · signal intake — every new signal, BOTH buckets (correlated + unrelated)
Signals still split correlated / unrelated (as in Identify/Validate→Correlations). On arrival each
signal hits the same gate:
1. DUPE CHECK — content-hash first (free; literal repeats) → cosine ≥ high threshold (paraphrases),
   vs existing signals.
   - dupe → find the match → `count++` (NO new row, NO 3B call). Done.
   - not a dupe → cheap Mistral-3B classify: `solution` vs `not` (statement / yapping).
     - solution → store flagged `solution`, count = 1.
     - not a solution → store as a plain related signal, count = 1.
- Output: both buckets hold signals tagged solution/not, each with a dedup `count` = SUPPORT STRENGTH.

## Phase 2 · what becomes a solution candidate (enters Decide)
- Correlated `solution` signals + their counts → flow forward AUTOMATICALLY.
- Unrelated `solution` signals → enter ONLY when the PM marks one as evidence → then same rule.
- Non-solution signals stay in their related buckets (they don't become solutions).

## Phase 3 · attach — each solution-signal vs the PM's CURRENT solution
- A · aligns → attach to the CURRENT solution.
- B · contradicts → aligns with another solution?
  - yes → attach to that OTHER solution.
  - no → CREATE A NEW solution (joins the "other" pool for future signals).
- C · neither → attach to the CURRENT solution.
- Engine: NLI + cosine (ML) decides aligns/contradicts/neither (NLI catches "raise vs lower the
  temp" that cosine alone misses). The `count` rides along as support.

## Phase 4 · worth verdict — every attachment, ML + AI, 4-level
| dot | meaning |
|---|---|
| 🟢 green | worth it → + short "how it helps" note |
| 🟡 yellow | a little worth it |
| ⚪ grey | neutral |
| 🔴 red | not worth it |
- ML scores the worth (deterministic, reproducible); AI writes the grounded "how it helps" reasoning.
- Same split as `_correlate_signal_to_initiative` (cosine/ML decides, GLM writes prose), extended to
  solutions + the 4-level scale.

## Phase 5 · Validate → Correlations now shows SOLUTIONS too (NEW layer)
The Correlations sub-tab keeps its existing SIGNAL correlations and adds a SOLUTION layer:
- Correlated solutions — solution-signals that align (with the current solution / each other).
- No-correlation solutions — those that contradict or stand alone.
- For each: show HOW they correlate with each other — the align/contradict/neither relationship +
  grounded "how" reasoning + the support count — so the PM sees WHY two solutions relate or don't.

## Carry-over rules
- 🔴 red solution-signals STAY attached, just flagged "not worth it" — nothing hidden/discarded.
- A new solution (case B-no) JOINS the "other" pool for later signals.
- The dedup `count` = SUPPORT STRENGTH; feeds the worth verdict + the ranking/order of solutions.

## Embeddings
- Use the SMALLEST + FASTEST + most accurate embedding model available/cached. Prefer reusing the
  stack's existing small model (EmbeddingGemma, already loaded + the read-path's reproducible cosine
  gate) IF a tinier one isn't cleanly callable; otherwise a tiny sentence-transformer (bge-small /
  MiniLM). REQUIREMENT: solution-signals and solutions MUST be embedded in the SAME space so cosine
  is valid. Decide's embeddings can be its own internally-consistent space (both sides same model).

## Hard requirements
- Backend + ArcadeDB persistence + WORKING frontend, end-to-end, no errors.
- Everything selected/computed persists in DB (like Identify/Validate) and does NOT re-run the LLM on
  every view — computed once, cached, re-derived only when inputs change (mirror `hypotheses_v`).
- Click-to-detail works: clicking a solution / signal shows its full detail (members, counts,
  align/contradict reasoning, worth note, evidence).
- ArcadeDB gotchas: no reserved-word SET columns (use neutral `:p_*` params), INSERT CONTENT for
  maps, no index on big tables, per-workspace DB via the auth.context contextvar.

## Study findings (locked — file:line map)
EMBEDDINGS: reuse `memory.embed.embed(text)` / `embed_many` (EmbeddingGemma 768-d, L2-norm, cosine=dot;
brain/embedder.py). It's the stack's small/warm model + the read-path's reproducible cosine gate — one
shared vector space. (A separate tiny model would fragment the space; reuse is the right call.)
NLI (contradiction): `brain/verifier.py` `entailment_score(premise, hyp)` → entail|neutral|contradiction.
CHEAP CLASSIFY: `_nvidia_complete(msgs, model="ministral-3b-2512", reasoning_effort=None)` (needs Mistral keys)
 — fallback to gpt-oss-120b if Mistral unavailable. JSON via `_parse_json_obj` (server.py:2464).
GENERATE: `_nvidia_complete(model="openai/gpt-oss-120b", reasoning_effort="low", seed=)`.
TEMPLATE (clone for solutions): hypotheses — `_HYP_BUILD_VERSION` (server.py:2979), `_recover_hypotheses`
 (3023), `_normalize_raw_hyps` (2982), `_build_initiative_hypotheses` (3109), `_current_hypothesis_cards`
 (3174), `_hyp_envelope` (3158), `_hyp_overall` (3148); store `set_hypotheses` (521), `add_signal_hypothesis`
 (631), `bump_hypothesis_evidence` (677); endpoints GET hypotheses (3193), POST anchor (3215); frontend
 HypothesesView.js + getHypotheses/anchorHypothesis (initiativesApi.js 83-91) + CSS iv-hyp-* (514-685).
CREATE HOOK: server.py POST /api/initiatives (2891-2939) — after `validate` (~2916) call
 `_generate_default_solutions(result, problem_statement, ident, clusters)`; add `solutions_src` to payload;
 persist in initiatives/store.py create_from_investigation (351-410) + _shape (308-347).
SIGNAL INTAKE call sites: chat tag (server.py:1884), transcript (1975), file (3876), mark (3448-3481);
 per-signal engine `_persist_signal_correlation` (3759-3804) + `signal_clusters` (files.py:296-358) +
 `set_correlation`/`mark_evidence`/`unmark_evidence` (files.py 393-431). Correlation cosine
 `_cosine_categorize` (3568), thresholds INITIATIVE_RELATED_COSINE=0.50/FIT=0.55 (3549-3550).
STAGE TABS: top-level `tab` (Identify/Validate/Decide/...) in InitiativesPage.js; Validate sub-tabs
 VAL_SUBTABS=['Graph','Correlations','Hypotheses'] (1399), ValidateTab (1399-1469). Decide = its own
 top-level stage tab. Phase-5 solution layer goes in CorrelationsView.
DB: per-workspace via auth.context contextvar (implicit); ArcadeDB INSERT CONTENT :doc, UPDATE SET with
 neutral `:p*` params, no reserved-word columns, no index.

## Progress log (update as built)
- [x] Phase A study (5 agents) — done
- [x] Backend: data model — solutions_src/solutions/solutions_v/solutions_polish/current_solution_id (store.py _shape+create) + files.solution_meta
- [x] Backend: store helpers — set_solutions/set_solutions_src/set_current_solution/add_solution/attach/detach + files set_solution_meta/bump (TESTED 15/15 on ws_atmos_test)
- [x] Backend: default-solution generation at creation (_generate_default_solutions, hooked in create) + lazy backfill for old initiatives (TESTED: 5 grounded solutions)
- [x] Backend: intake — _decide_classify (3B-style) TESTED 4/4 (solution/statement/yapping); dedup (hash+cosine); count
- [x] Backend: attach A/B/C — cosine (align/neither) + DeBERTa-NLI (contradiction) TESTED 3/3 incl. the high-cosine contradiction case (0.625 cos but 0.999 NLI → contradicts)
- [x] Backend: worth verdict 4-level (green/yellow/grey/red) + _decide_worth_prose
- [x] Backend: endpoints GET /solutions (+lazy backfill+cache), GET /solutions/{sid}, POST /solutions/{sid}/select — registered, server reloaded clean
- [x] Backend: wired intake into _persist_signal_correlation + mark/unmark endpoint
- [x] Frontend: DecideView.js + Decide tab in InitiativesPage + getSolutions/selectSolution/getSolutionDetail API + iv-dec-* CSS
- [x] Frontend: Correlations solution layer (Phase 5) — SolutionCorrelations in CorrelationsView + iv-cor-sol* CSS
- [x] E2E: frontend compiles clean (static import in app/page.js bundle, 0 build/console errors); backend server reloaded clean, all endpoints registered

## STATUS: BUILT + backend verified end-to-end. Frontend compiles; live authed UI click-through is the
## only step I can't run myself (auth-gated; I won't enter credentials). The user opens Decide on any
## initiative → lazy backfill generates the default solutions (gpt-oss) → pick current → new signals
## classify+attach with worth dots. Everything persists; the LLM never re-runs on a plain view.
- [ ] Backend: decide store + schema
- [ ] Backend: default-solution generation at creation
- [ ] Backend: intake dedup + 3B classify + counts
- [ ] Backend: attach A/B/C (NLI + cosine)
- [ ] Backend: worth verdict (4-level)
- [ ] Backend: endpoints (+ persistence/versioning)
- [ ] Frontend: DecideView + solution cards + worth dots + detail panel
- [ ] Frontend: Correlations solution layer (Phase 5)
- [ ] E2E test + bug fixes

---

## SOLUTION-CLUSTERS (Identify + Validate→Correlations) — BUILT + verified 2026-06-23

A solution = a **CLUSTER of signals** (anchor + duplicates + same-meaning folds; a lone solution-signal = a
cluster of 1). Built straight from the solution-classified SIGNALS (NOT `solutions_src`) so a correlated
solution-signal that hasn't attached to a Decide solution still surfaces as a cluster (the symmetric,
signal-first model — the old `solutions_src`-only approach returned empty for exactly that case).

**Backend (`server.py`):**
- `_group_solution_signals(pool)` — anchor + SAME-MEANING fold (`_dec_embed` cosine + `_decide_same_solution`
  NLI-not-contradiction); each signal carries its dupe `count`, cluster count = Σ. Fail-open (no folds) if the
  embedder is cold. Shape: `{anchor_signal_id, statement, label, count, member_count, member_signal_ids, source, members}`.
- `_sol_cluster_inter(clusters)` — INTER-correlation between clusters (how they relate to EACH OTHER): cosine +
  NLI → `same | aligns | contradicts` (unrelated dropped), ranked. **CACHED** by sha1(cluster statements) in
  `~/.cache/atmos_kg/solinter_*.json` so the polled evidence read never recomputes the O(k²) NLI.
- `_build_solution_clusters(it, db)` — pools the initiative's solution-signals, splits CORRELATED
  (`correlation.correlated` OR `marked_evidence` → auto-carry to Decide) vs NO-CORRELATION (markable), groups
  each, returns `{correlated, no_correlation, inter:{correlated, no_correlation}}`. Exposed on the detail
  endpoint (`it["solution_clusters"]`, for Identify) AND the evidence endpoint (for Correlations).
- **OPEN SEAM** `_route_solution_cluster_to_decide(iid, cluster, source, db)` — deliberately light no-op
  (returns a receipt + TODO). Invoked for every correlated cluster (auto, from the evidence endpoint) and for a
  marked no-correlation cluster (from the cluster-mark endpoint). The full Decide consumption (cluster →
  `solutions_src` entry, signal re-routing) is the single place to flesh out later — kept open per the user.
- `POST /api/initiatives/{iid}/solution-cluster/mark` (`SolutionClusterMark{member_signal_ids, marked}`) — marks
  EVERY member signal via the existing per-signal mark flow (→ eligible → Decide attach), then invokes the seam.

**Frontend:**
- Identify (`InitiativesPage.js`): a "💡 Solution clusters" section — Correlated + No-correlation groups, each a
  card list with statement + ×count + "N merged" (`.iv-solc-*` CSS).
- Correlations (`CorrelationsView.js` `SolutionCorrelations`/`SolClusterCard`): rebuilt off `ev.solution_clusters`
  — Correlated section ("carries to Decide automatically", NO mark button) + No-correlation section (mark-as-
  evidence button per cluster → `markSolutionCluster`). Each card shows ×count, "N merged", and inter-correlation
  edges ("same solution / aligns / contradicts — <other cluster>"). `markSolutionCluster` added to `initiativesApi.js`.

**Verified:** real workspace `ws_atmos_test`/`in_227f9982a2fa` → 1 correlated cluster (count=2, the folded
"Replace the machine" signal), 0 no-correlation. Synthetic engine test → two paraphrases fold to 1 cluster
(count=4, 2 members); "lower temp" ↔ "raise temp" = **contradicts** (cos 0.915, NLI caught it); "SOP packet" ↔
"raise temp" = aligns. Server reloaded (route registered), frontend compiles (HTTP 200, no errors).

### Relocation fix (2026-06-23, per user): solution clusters belong in CORRELATIONS, not Identify
- REMOVED the Identify solution-clusters section + its `it["solution_clusters"]` detail-endpoint computation +
  the orphaned `.iv-solc-*` CSS (user: "why adding in indentify wtf").
- `SolutionCorrelations` MOVED to the TOP of Validate→Correlations (right after the intro, before the raw signal
  sections) so the counts are the first thing seen. Order: intro → solution clusters → Correlated/No-correlation signals.
- `SolClusterCard` now shows the count breakdown the user asked for: ×N total + "N signals in this cluster · X
  same-meaning · Y duplicates" (related = member_count−1, duplicates = count−member_count), plus inter-correlation
  pills ("relates to: same/aligns/contradicts · <other cluster>"). Verified live envelope for in_227f9982a2fa:
  1 correlated cluster "Replace the machine…" ×2 (1 duplicate), 0 no-correlation, inter empty (single cluster).

### Solution-cluster → HYPOTHESIS flow (Validate→Hypotheses, solutions only) — BUILT + verified 2026-06-23
The signal→hypothesis routing ALREADY runs at ingest (`_correlate_signal_to_initiative` → `_apply_correlation_to_hypotheses`:
cosine-fit ≥ INITIATIVE_FIT_COSINE → `bump_hypothesis_evidence` (attach + confidence ↑), else novel → `add_signal_hypothesis`).
So a correlated SOLUTION signal already lands on a hypothesis. NEW work = surface it on the Hypotheses tab for SOLUTIONS ONLY,
read-only from the ledger (no re-routing, no LLM, no GET mutation):
- `_map_solution_clusters_to_hypotheses(it)` — for each CORRELATED solution-cluster, find its hypothesis from
  `hypotheses_src`: member ∈ `from_signal_id` → CREATED (is_new); member ∈ `contributors` → ATTACHED. `_cluster_cosine_fit`
  is a DISPLAY-only fallback if a cluster isn't in the ledger. Returns `{flow, by_hyp}`.
- `_attach_solution_flow(it, cards)` annotates each hypothesis card with `solution_clusters` (backing) + `solution_signal_count`;
  wired into BOTH the GET hypotheses endpoint and the anchor endpoint (AFTER caching → cache stays clean).
- OPEN SEAM (the "second lane") `_route_solution_hypothesis_to_decide(iid, cluster, hid, is_new)` — light no-op invoked per
  cluster, mirrors `_route_solution_cluster_to_decide`; the Decide consumption is left to wire later.
- Frontend `HypothesesView.js`: each card shows a "N solutions" meta chip + an expand section "Solution clusters that landed
  here" (ATTACHED·confidence↑ / created-this tag + statement + ×count); intro shows "N solution clusters routed here".
- Verified live (in_227f9982a2fa): the "Replace the machine" cluster ×2 → FIT H2 (read from ledger, routed=True), H2 card
  backed by 1 cluster / 2 signals, intro.solution_clusters=1. Frontend compiles (HTTP 200), backend reloaded.

### Hypotheses tab — premium "Solution alignment" flow board (UI, 2026-06-23)
Per user ("make it more visible/premium, show that this solution comes in and aligns to this hypothesis"): added a
prominent SolutionFlow board at the TOP of the Hypotheses tab (HypothesesView.js `SolutionFlow` + `.iv-hyp-flow*` CSS).
Column-aligned grid (1fr·auto·1fr): LEFT = incoming solution cluster (source icon + statement + N signals + ×count,
green left-accent), MIDDLE = a connector line with an "aligns to" / "creates new" pill + arrow, RIGHT = the hypothesis
it lands on (H-id + confidence% + ↑, band-colored border). Header summary ("N clusters · M signals · K aligned").
Reads from `env.solution_flow` (already returned). Responsive (stacks <760px). Per-card detail (the "Solution clusters
that landed here" section) kept on expand. Frontend compiles (HTTP 200). Live on reload of the Hypotheses tab.

### Confidence rises with aligned solution clusters (grounded + bounded, 2026-06-23)
User: more aligned solutions → higher confidence (per-hypothesis AND whole-initiative). The old model capped every
hypothesis at the investigation's STATIC overall verdict, so aligned solutions couldn't push past it and the
initiative-wide number never moved. Added a CORROBORATION boost (server.py):
- `_sol_conf_boost(n_clusters, n_signals, max, scale)` — bounded, DIMINISHING (1−e^-eff/scale): distinct aligned
  clusters drive it, extra signals add a small log nudge; asymptotes to `max`, capped at INITIATIVE_CONF_CEIL=95.
- Per-HYPOTHESIS (`_attach_solution_flow`, read-time, cache stays clean): each card's confidence += boost from ITS
  aligned solution clusters (HYP_SOL_BOOST_MAX=22, scale 2.5) → can now rise ABOVE the base verdict; band recomputed.
- Whole-INITIATIVE (`_initiative_overall_eff`): base verdict + boost from total aligned clusters (INIT_SOL_BOOST_MAX=15,
  scale 3.0). Applied to intro.overall (Hypotheses) AND it.confidence_pct + validate.confidence.overall in the detail
  endpoint (response-only — recomputed each read, never persisted/compounded). overall_base/overall_boost exposed.
- Frontend: hypothesis card shows "+N from solutions" chip; intro explains "X% = base Y% + Z from aligned solutions".
- Verified live (in_227f9982a2fa, 1 aligned cluster ×3): initiative 22%→27% (+5); H2 17%→26% (+9). Diminishing + capped.
  Knobs: INITIATIVE_CONF_CEIL / HYP_SOL_BOOST_MAX / HYP_SOL_SCALE / INIT_SOL_BOOST_MAX / INIT_SOL_SCALE.

### "solution" is the SPEECH ACT, not initiative-relatedness (2026-06-23)
User: an unrelated proposal ("optimize the auth code", "add Klarna as a payment gateway") that IS a solution should
be labeled Solution (so noise/statement/solution applies to UNRELATED signal clusters too, not just related ones).
The old `_decide_classify` prompt required a solution to "address THIS initiative's problem", so unrelated proposals
fell to yapping/statement. Fix (classification path only):
- PROMPT (`_decide_classify`): 'solution' = PROPOSES a concrete fix/action/change — label it solution EVEN IF
  unrelated to the initiative (relatedness is judged separately); 'statement' = observation/finding, NO proposal;
  'yapping' = pure noise. Context still feeds the prompt for domain/phrasing, not the label.
- VERSIONED so existing mislabels re-classify: `_DECIDE_CLASSIFY_V=2` in the classify cache key; `solution_meta.cls_v`
  stamped; `_decide_unlabeled_files` re-queues stale (`cls_v<V`) NON-dupe statement/yapping signals only;
  `_decide_process_signal` re-classifies those IN PLACE (classify-only — keeps hash/count, NO dedup re-bump). Dupes +
  already-solution signals untouched (no count inflation, no wasted GLM).
- Uncorrelated re-classified solutions are NOT auto-attached (not eligible) — they just become no-correlation solution
  clusters (markable → Decide), exactly as designed.
- Verified live (in_227f9982a2fa): "optimize auth code" + "add payment gateway" yapping→SOLUTION (cls_v=2); 3
  observations stayed statement; they now appear as 2 NO-CORRELATION solution clusters. Frontend unchanged (the
  records "Solution?" column + no-correlation clusters already read is_solution). HTTP 200.

### DECIDE CARRY — solution clusters become Decide solutions, end-to-end (BUILT + verified 2026-06-23)
5-agent study (study-decide-wiring) mapped the backend + UI; then wired the carry surgically.
- `_integrate_solution_clusters_into_decide(it, iid, db)` (server.py): builds `_build_solution_clusters`, takes the
  CORRELATED pool (which already contains BOTH auto-correlated clusters AND PM-marked no-correlation clusters —
  marking routes a signal into corr_pool), and for each cluster: seeds a NEW Decide solution (idempotent by
  `add_solution` from_signal_id=anchor) OR merges into a NEAR-DUPLICATE existing solution (cosine ≥ DECIDE_DUPE_COSINE
  **0.90** + not-contradiction — NOT the loose 0.55 same-meaning, which wrongly folded "replace the machine" into the
  domain-adjacent default "printed SOP packet"). Attaches each member via `attach_signal_to_solution` (idempotent by
  signal_id; SKIP if already attached → no write-on-read churn), worth carried (uncomputed 'grey' → **'green'** since
  these signals PROPOSED the solution = strong support), relation 'aligns', count folded.
- Wired at: GET /api/initiatives/{iid}/solutions (carries on view, re-fetch after) + the cluster-mark endpoint
  (carries a marked cluster immediately). `_route_solution_cluster_to_decide` stays a light receipt for the evidence
  endpoint (no write-on-read there). Never auto-picks current (PM chooses).
- Frontend (DecideView.js): solutions already expand to a worth-dot attachment list; made the **colour dot LEAD**
  each row + a colour-matched left border (`.iv-dec-att-dot` + `border-left`), so expanding a solution shows a clean
  colour-coded list (mirrors the hypothesis expand). Worth legend already present.
- VERIFIED live (in_227f9982a2fa): correlated → S6 "Replace the DTF machine" ×3 + S7 "Streamline supply chain",
  both green, own solutions; marked "Optimize the auth code" → carries as S8 green; defaults stay clean (0 atts);
  distinct proposals stay distinct (no false merge); **idempotent 8/8/8 across 3 GETs**; frontend compiles (HTTP 200).
  Test mark cleaned up afterward (workspace left at the correct auto-carry state). Knobs reuse DECIDE_DUPE_COSINE.

### DECIDE — proceed-gate + merge fix + double-attach fix + remove button (BUILT + verified 2026-06-23)
1. MERGE FIX (a half-written restatement of S1 wrongly seeded a NEW solution S8): the cluster→existing-solution
   merge was at DUPE 0.90; a genuine same-solution ("Implement printed SOP packet…" vs the default S1) measures
   cos 0.83, a distinct one ("replace the machine") 0.585 → new knob DECIDE_MERGE_COSINE=0.78 cleanly merges the
   former into S1, keeps the latter its own solution. Verified: "SOP as its own solution: 0", merged into S1 (support 2).
2. DOUBLE-ATTACH FIX: the SOP signal was on S1 (per-signal _decide_process_signal attach) AND S8 (cluster carry).
   DECIDE_PERSIGNAL_ATTACH=0 → _decide_process_signal now CLASSIFIES only; the cluster integration is the SOLE
   Decide attacher. No more one-signal-on-two-solutions.
3. PROCEED-TO-DECIDE GATE: new `decide_proceeded` flag. The carry runs ONLY when proceeded; before that clusters
   accumulate (GET /solutions returns `gate:{proceeded,pending,confidence,threshold,low_confidence}`). After
   proceeding, NEW clusters keep flowing on each view (list grows). `POST /decide/proceed {proceed,force}` — low
   confidence (<threshold) requires force. cluster-mark endpoint only carries when proceeded.
4. REMOVE BUTTON: `DELETE /solutions/{sid}` (signal-born only) → `remove_solution` drops it + records the anchor in
   `decide_dismissed` so the carry never re-adds it. Frontend trash button on signal-born cards (confirmDialog).
5. Frontend (DecideView.js): gate banner (`.iv-dec-gate`, "N solutions ready · Proceed to Decide", force on low conf),
   per-card remove button (`.iv-dec-remove`), proceedDecide/removeSolution API. Color-dot attachment list already there.
   Verified live: gate(pending 3, low-conf) → proceed/force → SOP merges into S1 + machine/supply distinct, no S8, no
   double-attach; remove → dismissed, not re-carried; idempotent; HTTP 200. Workspace reset to the clean not-proceeded state.
   Knobs: DECIDE_MERGE_COSINE, DECIDE_PERSIGNAL_ATTACH.

### Proceed-to-Decide GATE moved to Validate (2026-06-23)
Per user: the "Proceed to Decide" button belongs in VALIDATE, and no data enters the Decide section until pressed.
- `_decide_gate_info(it)` → {proceeded, pending, confidence, threshold, low_confidence}; added to BOTH the evidence
  endpoint (Validate → Correlations) and the solutions endpoint envelopes as `gate`.
- Frontend: the Proceed banner moved from DecideView → **CorrelationsView** (top, `.iv-cor-proceed`): "N solution
  clusters waiting · Proceed to Decide" (force on low confidence via confirmDialog) → `proceedDecide`; a `done`
  state shows "In Decide" after proceeding. DecideView now renders a **LOCKED** state (`.iv-dec-locked`) when
  `gate.proceeded===false` (hides all solutions incl. defaults), and the full solution list once proceeded.
- Backend gate unchanged: carry only runs when `decide_proceeded`; after proceeding new clusters keep flowing on
  each view. Verified: evidence+solutions gate {proceeded:false,pending:3}; proceed(force) → S6/S7 carried; reset.
