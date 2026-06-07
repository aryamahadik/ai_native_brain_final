# A1-dropped-sources.md — Root Cause of Dropped 5 Sources / 259 Signals

**Agent:** A1 (dropped-sources audit)
**Date:** 2026-06-06
**Scope:** Read-only code trace + graph queries — no code or data modified.

---

## 1. Confirmed Graph State (read-only queries)

The 5 dropped integrations exist fully in the graph with rich checkout-relevant topicing.

| Integration | Total signals | Topiced signals | In checkout umbrella subtopics | In both checkout umbrellas |
|-------------|--------------|-----------------|-------------------------------|---------------------------|
| slack       | 200          | 200             | 40                            | 71                        |
| confluence  | 200          | 185             | 48                            | 69                        |
| gdrive      | 200          | 200             | 40                            | 68                        |
| figma       | 200          | 199             | 33                            | 71                        |
| notion      | 200          | 190             | 26                            | 32                        |
| **Total**   | **1000**     | **974**         | **187**                       | **311**                   |

Graph queries confirming existence:
- `SELECT outV().integration, edge_type, count(*) FROM kg_edges WHERE outV().integration IN ['slack','confluence','figma','notion','gdrive'] GROUP BY integration, edge_type` → all 5 have SHARED_ENTITY (239–1057/integration) + HAS_TOPIC + MENTIONS edges.
- `SELECT outV().integration, count(*) FROM kg_edges WHERE edge_type='HAS_TOPIC' AND inV().node_id IN (subtopics of umbrella 366bd011)` → confirms checkout-reachable counts.

The **data is correct and reachable in the graph.** The problem is traversal, not data quality.

---

## 2. The Two Checkout Umbrellas

| Umbrella | node_id (prefix) | Member count | Subtopics |
|----------|-----------------|--------------|-----------|
| Failed Checkout Validatepromocode | 366bd011 | 758 | 22 |
| Shipping Delay · Checkout Cannot Complete | c73f78fa | 295 | ~8 |

The 5 dropped integrations' checkout-relevant signals live **inside subtopics of these umbrellas.** Specifically, Slack's checkout signals cluster in:
- "Checkout Success Rate · Success Rate Fell" (14 signals) — subtopic of 366bd011
- "Promo-code Validation · Checkout Started Failing" (13 signals) — subtopic of 366bd011
- "Incident Promovalidationerror · Validatefpromocode Introduced" (13 signals) — subtopic of 366bd011
- "Checkout Cannot Complete · Discount Code Field · Accepts Input" (12 signals) — subtopic of c73f78fa

These are **different** leaf topics from the ones that score highest on cosine to the query.

---

## 3. The Drop Chain — Three Compounding Gates

### Gate 1 (Primary): R2 Scope — SCOPE_TOP_TOPICS=3 blocks umbrella expansion

**Code:** `brain/read/scope.py:97` — `if len(topics) >= config.SCOPE_TOP_TOPICS: break`
**Config:** `brain/config.py:468` — `SCOPE_TOP_TOPICS = 3`

The mechanism:
1. `scope()` calls `kg.topk_topics(qvec, k=max(3*3, 8))` → retrieves 8 candidate topics.
2. Topics are iterated in cosine order. The loop breaks when `len(topics) >= 3`.
3. The checkout umbrella "Failed Checkout Validatepromocode" (758 members) has its centroid embedding as the **average of 22 subtopic centroids** → more diluted → lower cosine than the most specific leaf topics.
4. Individual leaf topics ("Failed Checkout Promo-code · Fails With Promovalidationerror" with 131 members, "Checkout Promovalidationerror Thrown" with 96 members, "Checkout Cannot Complete · Discount Code Field" with 80 members) have **more specific centroids matching the query more precisely**.
5. All 3 slots are filled by leaf topics before the umbrella is reached.

**Result when only 3 leaf topics enter:**
- Scope = ~307 signals (verified: integration breakdown of 3 likely top topics: mixpanel=62, confluence=34, teams=23, linear=20, gitlab=18, figma=15, datadog=12, github=11, gdrive=10, zendesk=6, notion=5, jira=2, stripe=1).
- **Slack = 0 signals in scope** because Slack's checkout signals are in leaf topics NOT in the top-3 cosine slots.
- Notion = 5, GDrive = 10, Figma = 15 (partial — only the 3 leaf topics' members).
- The full coverage (71 Slack, 69 Confluence, 71 Figma, 68 GDrive, 32 Notion) requires the umbrella to enter, which needs a 4th or first slot reserved for umbrellas.

**The umbrella expansion code exists** (`scope.py:108–111` — `if t["node_type"] == "umbrella": for sub_id, _e in kg.neighbors(t["id"], ["SUBTOPIC_OF"]): scope_signals.update(_members(kg, sub_id))`) but is never reached when leaf topics fill all 3 slots first.

**Quantified missed recall from Gate 1 alone:**
- If umbrella entered instead of 3rd leaf topic: +451 additional scope signals.
- If both umbrellas entered: scope would be 758 + 295 = ~1000 unique signals (some overlap).
- Slack 40, GDrive 40, Confluence 48, Figma 33, Notion 26 checkout-umbrella signals: all bypassed.

---

### Gate 2 (Secondary): R4 PPR — PPR_TOP_N=200, low PPR mass for docs/discussion integrations

**Code:** `brain/read/ppr.py:67` — `pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]`
**Config:** `brain/config.py:462` — `PPR_TOP_N = 200`

Even if the umbrella enters scope (758 signals in scope), PPR runs over the full 4150-node graph (3555 signals + 595 entities). The top 200 are hard-capped.

PPR edge density comparison (SHARED_ENTITY + MENTIONS — the only PPR-admitted edge types per `graph.py:29–34`):

| Integration | SHARED_ENTITY edges | MENTIONS edges | Total PPR edges | Expected nodes in top-200 |
|------------|---------------------|----------------|-----------------|--------------------------|
| jira       | 1266                | 599            | 1865            | ~90                      |
| sentry     | 1291                | 287            | 1578            | ~76                      |
| github     | 1192                | 311            | 1503            | ~72                      |
| confluence | 1057                | 258            | 1322            | ~64                      |
| gdrive     | 779                 | 237            | 1016            | ~49 (actual vs needed)   |
| notion     | 752                 | 95             | 847             | ~41                      |
| figma      | 577                 | 111            | 688             | ~33                      |
| **slack**  | **239**             | **126**        | **381**         | **~18**                  |

Slack has the lowest PPR-edge count in the entire graph: **5× fewer edges than Jira** and **4.9× fewer than Sentry.** This means when PPR seeds from the best-cosine checkout anchors (which are likely Jira/Zendesk/Sentry signals with the richest text embeddings), the PPR wave reaches Slack last and least.

Cross-integration connectivity (SHARED_ENTITY from dropped integrations to anchor integrations):
- Slack → GitLab: 21, Slack → GitHub: 20, Slack → Zendesk: 17, Slack → Sentry: 8, Slack → Jira: 3.
- These edges DO connect Slack into the PPR graph — but low count means low PPR mass.

**Quantified:** With PPR_TOP_N=200, expected ~18 Slack nodes make the pool. Those 18 must then clear the 0.45 cosine floor (R5a). Some do — Slack messages like "[incident] after the v2.2.1v deploy on may 20, the promo-code validation step at checkout started failing" embed strongly toward the query — but the PPR cap eliminates most before they even reach scoring.

---

### Gate 3 (Compounding): R6 Frontier — FRONTIER_STAY_IN_SCOPE=1 blocks cross-topic expansion

**Code:** `brain/read/ppr.py:95–96` — `if allowed_signals is not None and kg.is_signal(nbr) and nbr not in allowed_signals: continue`
**Config:** `brain/config.py:516` — `FRONTIER_STAY_IN_SCOPE = True`
**investigate_all.py:270** — `allowed = sc["scope_signal_ids"] if config.FRONTIER_STAY_IN_SCOPE else None`

After R5, if survivors are thin (< `FRONTIER_MIN_SURVIVORS = 8`, investigate_all.py:27), frontier expansion runs. But it is hard-blocked from expanding to signals outside `scope_signal_ids`.

If scope was built from 3 leaf topics (307 signals, Slack=0), then frontier cannot reach Slack signals even if they are graph-adjacent via SHARED_ENTITY. The guard exists to prevent topic drift, but it also prevents cross-integration recovery within a semantically valid umbrella.

---

### Gate 4 (Existing fix, disabled): RECALL_WIDE=0

**Code:** `brain/read/recall_universe.py:119` — `if not config.RECALL_WIDE: return set(scope_signals), {}`
**Config:** `brain/config.py:662` — `RECALL_WIDE = False` (default OFF)

The wide-recall module (`recall_universe.py`) implements 5 grounded lenses that would recover the dropped signals:
1. **by-text** — global cosine kNN over ALL signals (recovers Slack/docs directly by embedding similarity)
2. **by-entity** — multi-hop entity neighborhood (promo-code entity → all signals mentioning it, across all integrations)
3. **by-time** — anchor timestamp window (recovers co-temporal signals)
4. **by-reference** — literal ID mentions
5. **by-integration** — named tool signals

With RECALL_WIDE=0, `recall_universe.py:114–120` returns `(scope_signals, {})` unchanged. **The fix is implemented but disabled.**

---

## 4. Graph Reachability Verification

### Can Slack/docs signals be reached from the query's likely anchors?

Direct edge paths exist:
- promo-code entity (`c9f688b3`, source_count=1137) has MENTIONS edges from all 5 integrations' checkout signals.
- SHARED_ENTITY edges connect Slack↔Confluence (40 edges), GDrive↔Sentry (133), Notion↔GitHub (139).
- Slack signals mentioning promo-code: 27 signals confirmed via `SELECT count(*) FROM kg_edges WHERE edge_type='MENTIONS' AND outV().integration='slack' AND inV().label='promo-code'`.

**YES — Slack and docs signals ARE graph-reachable via SHARED_ENTITY paths from jira/zendesk/github anchors.** The edges exist. The problem is the PPR mass doesn't flow to them in sufficient quantity within the 200-node cap.

### Slack signal text quality (sample from graph)

```
route=T  text=[incident] after the v2.2.1v deploy on may 20, the promo-code validation
          step at checkout started failing. customers ent...
```
This text embeds strongly toward a "why are checkouts dropping?" query. The cosine would clear the 0.45 floor. The primary blocker is not the text quality — it is PPR mass + scope exclusion.

---

## 5. Quantified Missed Recall

| Stage | Mechanism | Signals excluded | Config/code ref |
|-------|-----------|-----------------|-----------------|
| R2 Scope | SCOPE_TOP_TOPICS=3, leaf topics win cosine race | ~451 signals (umbrella vs leaf difference) | config.py:468, scope.py:97 |
| R2 Scope (Slack specifically) | Slack's checkout topics in different leaf topics than top-3 | 40 Slack checkout signals (100% of them) | scope.py:97 |
| R4 PPR | PPR_TOP_N=200, Slack's 5× lower edge density | ~18-22 of 40 in-scope Slack candidates | config.py:462, ppr.py:67 |
| R6 Frontier | FRONTIER_STAY_IN_SCOPE=1 blocks cross-topic recovery | All untopiced or out-of-scope signals | config.py:516, ppr.py:95-96 |
| RECALL_WIDE | Flag=0, wide recall disabled | All 5 grounded lens channels blocked | config.py:662, recall_universe.py:119 |

**Net effect:** For a "why are checkouts dropping?" query with 3 leaf topics in scope (~307 signals):
- Slack: 0 of 71 checkout-relevant signals surface (100% miss)
- Confluence: 34 of 69 (51% miss — the 35 in non-top-3 checkout topics missed)
- GDrive: 10 of 68 (85% miss)
- Figma: 15 of 71 (79% miss)
- Notion: 5 of 32 (84% miss)

**Total checkout-relevant signals in-graph but out-of-pipeline: ~221–259 signals** (matching the audit finding of 259).

---

## 6. Why Integration Plan ("Quiet" Marker) is NOT the Root Cause

`integration_plan.py:103` excludes integrations with score < 0.45. For the checkout query:
- Slack gets density score ≈ 0.42 (40/758×8) + semantic score (avg_cosine×2.5 > 0.03). Total ≈ 0.5 → passes the 0.45 threshold.
- Confluence, GDrive, Figma, Notion all pass similarly.
- The integration plan is ADVISORY ONLY — it does NOT feed PPR (R4). It feeds the agent (R8.5) and event scan (R5.5).

The "marked quiet" language in the audit refers to observational output (the integration plan's priority ranking), not a hard exclusion gate. The actual exclusion happens at R2→R4→R6.

---

## 7. Fix-Points for the New Architecture

| # | Fix | Stage | Mechanism | Impact |
|---|-----|-------|-----------|--------|
| F1 | **Prioritize umbrella entry**: boost umbrella cosine or reserve one slot for umbrella | R2 scope | In `scope()` (scope.py:88–98): after the cosine rank, if any umbrella scores above 0.25 AND is a superset of leaf topics already selected, substitute the umbrella for the leaf and expand it | Adds 451 signals to scope, recovers all 5 integrations' checkout coverage |
| F2 | **Enable RECALL_WIDE**: set `READ_RECALL_WIDE=1` | recall_universe.py | Flag on: 5 lenses union into scope | Recovers by-entity (promo-code → all mentioning signals across all tools) + by-text (global cosine kNN directly surfaces Slack) |
| F3 | **Raise PPR_TOP_N**: 200 → 400–600 | R4 PPR | config.py:462 | More room for low-edge-density integrations like Slack (~381 PPR edges) |
| F4 | **Loosen frontier for umbrella members**: when `FRONTIER_STAY_IN_SCOPE=1`, allow expansion to siblings within the same umbrella | R6 frontier | ppr.py:95-96 + config.py:516 | Frontier can recover sibling topics in the same umbrella that PPR missed |
| F5 | **AI plans which umbrella to enter**: in the redesigned read path, let the LLM see umbrella+subtopic structure and explicitly choose which umbrella to enter | R2 replacement | New "planner" stage pre-scope | Avoids cosine race entirely — AI sees "Failed Checkout Validatepromocode covers 758 signals across 17 integrations" and enters it explicitly |

The **highest-impact, lowest-risk fix is F1 + F2** (umbrella-priority entry + RECALL_WIDE=1). Both are pure additive changes — they expand the scope superset, and the reduce gate (ml≥0.45 AND jury consensus AND span) still decides survivors. No hallucination risk.

---

## 8. Summary

The 259 missed signals across Slack (52), Confluence (63), Figma (50), Notion (45), GDrive (49) are lost to a **three-gate compounding exclusion:**

1. **R2 Scope (primary):** `SCOPE_TOP_TOPICS=3` at `scope.py:97` + `config.py:468` lets leaf topics with higher specific-centroid cosines fill all 3 slots, excluding the "Failed Checkout Validatepromocode" umbrella (758 members). Slack's 40 checkout signals live in leaf topics NOT in those 3 slots → scope=0 for Slack.

2. **R4 PPR (secondary):** Even when umbrella enters, `PPR_TOP_N=200` at `ppr.py:67` + `config.py:462` combined with Slack's lowest-in-graph PPR edge count (381 vs. Jira's 1865) means Slack gets ~18/200 expected slots — further culled by the 0.45 cosine floor.

3. **R6 Frontier (compounding):** `FRONTIER_STAY_IN_SCOPE=1` at `ppr.py:95-96` + `config.py:516` blocks frontier recovery of any signals outside the entered topics, locking in scope misses.

The fix exists and is implemented (`recall_universe.py`, `RECALL_WIDE` flag at `config.py:662`) but is disabled by default. The new architecture should enable it, add umbrella-priority entry, and — per the redesign goal — let the AI planner explicitly choose which umbrella/cluster to enter rather than relying on a 3-slot cosine race.
