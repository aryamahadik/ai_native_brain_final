# C2 — Recall + PPR + Score: Line-by-Line Analysis
**Agent:** C2-recall-ppr-score  
**Files studied:** `brain/read/recall_universe.py`, `brain/read/ppr.py`, `brain/read/score.py`,  
`brain/read/graph.py` (PPR graph construction), `brain/read/scope.py` (seed construction),  
`brain/read/reduce.py` (downstream gate), `brain/read/investigate_all.py` (orchestration),  
`brain/config.py` (all knobs)  
**Graph queries:** live `atmos_kg` (READ-ONLY)  
**Date:** 2026-06-06

---

## 1. Data Context (live graph, measured)

| Metric | Value |
|--------|-------|
| Total signal nodes in kg_nodes | 3,555 |
| Total signal rows in signal_clean | 3,555 |
| Topiced signal nodes (have HAS_TOPIC edge) | 3,444 (96.9%) |
| Entity nodes | 595 |
| Active edges | 26,826 total |
| SHARED_ENTITY edges | 13,356 |
| MENTIONS edges | 4,448 |
| HAS_TOPIC edges | 3,444 |
| REL_* edges | 1,476 |
| REFERENCES edges | **0** (deferred §3b, not materialized) |
| SIMILAR_TO edges | **0** (deferred §3b, not materialized) |
| TEMPORAL_NEAR edges | **0** (deferred §3b, not materialized) |

**Checkout umbrella ("Failed Checkout Validatepromocode"):**
- `node_id`: `366bd011-fcf6-4c50-9620-93bcd3f48277`
- 22 subtopics (SUBTOPIC_OF edges pointing to umbrella)
- 758 total member signals across subtopics
- Integration breakdown:  
  sentry=88, mixpanel=62, amplitude=62, github=51, confluence=48, teams=47, posthog=47, gitlab=44,  
  datadog=43, gdrive=40, slack=40, linear=38, figma=33, zendesk=32, stripe=30, notion=26, intercom=24, jira=3

---

## 2. Stage Walkthrough: Line by Line

### 2a. `recall_universe.py` — The WIDE multi-lens recall (DEFAULT OFF)

**Module:** `brain/read/recall_universe.py`  
**Entry:** `build()` at line 114

```python
def build(kg, query, qvec, scope_signals, named_integration, anchors=None, per_subq=None):
    if not config.RECALL_WIDE:
        return set(scope_signals), {}    # line 119-120 — EARLY EXIT when flag is OFF
    u = set(scope_signals)
    stats = {"topic": len(scope_signals)}
    u |= _lens_text(kg, qvec, stats)        # line 123
    u |= _lens_reference(kg, query, stats)  # line 124
    if named_integration:
        u |= _lens_integration(kg, named_integration, stats)  # line 126
    if anchors:
        u |= _lens_entity(kg, anchors, per_subq, stats)  # line 128
        u |= _lens_time(kg, anchors, stats)              # line 129
    stats["total"] = len(u)
    if len(u) > config.RECALL_UNIVERSE_MAX:
        u = _cap_by_cosine(kg, qvec, u, scope_signals, config.RECALL_UNIVERSE_MAX)  # line 132
    return u, stats
```

**When `RECALL_WIDE=0` (default):** returns `(scope_signals, {})` unchanged — byte-identical to the old path. The 5 lenses are completely bypassed.

**When `RECALL_WIDE=1`:** five lenses are unioned:

| Lens | Code | Threshold | Cap |
|------|------|-----------|-----|
| `_lens_text` | `kg.topk_signals(qvec, k=RECALL_TEXT_K=200, restrict=None)` | cosine ≥ `RECALL_TEXT_MIN_COSINE=0.45` | 200 signals |
| `_lens_reference` | regex `_REF_RE` on `normalized_text` | literal id match | `RECALL_REF_MAX=400` |
| `_lens_integration` | `kg.signals_for_integration(named)` | exact integration name | all signals |
| `_lens_entity` | BFS from anchor entities via SHARED_ENTITY/MENTIONS/REL_ | `RECALL_ENTITY_HOPS=2` | `RECALL_ENTITY_MAX=1500` |
| `_lens_time` | `signal_timestamp()` within `±RECALL_TIME_WINDOW_H=72h` of anchors | timestamp range | `RECALL_TIME_MAX=800` |

**`_lens_entity` (line 55-79) — the most powerful lens for cross-integration reach:**
```python
seeds = {e["id"] for e in anchors.get("entities", []) if e.get("id")}
for _hop in range(config.RECALL_ENTITY_HOPS):    # 2 hops
    for eid in frontier:
        for nbr, _e in kg.neighbors(eid, ["SHARED_ENTITY", "MENTIONS", "REL_"]):
            if kg.is_signal(nbr):
                out.add(nbr)
                if len(out) >= config.RECALL_ENTITY_MAX: return out   # early-out at 1500
```
Starting from anchor entities (e.g., promo-code: 1,137 mentions, v2.2.0: 797 mentions), 2 hops via SHARED_ENTITY/MENTIONS would reach **all integrations** including slack/confluence/figma/notion/gdrive. But this entire path is gated behind `RECALL_WIDE=0`.

---

### 2b. `ppr.py` — Personalized PageRank (R4) and Frontier (R6)

**Module:** `brain/read/ppr.py`

#### `run_ppr()` (line 28-42) — the core algorithm

```python
def run_ppr(kg, seeds, top_n):
    G = kg.g   # the networkx graph (data graph only: MENTIONS, SHARED_ENTITY, REL_*)
    pers = {n: float(w) for n, w in seeds.items() if n in G and w and w > 0}
    pr = nx.pagerank(G, alpha=config.PPR_ALPHA,    # alpha=0.85
                     personalization=pers,
                     weight="weight",              # hub-penalized weights
                     max_iter=300, tol=1.0e-7)
    return sorted(pr.items(), key=lambda x: -x[1])[:top_n]
```

**Key parameters:**
- `PPR_ALPHA = 0.85` (`config.py:461`) — restart probability. At 0.85, PPR is very local: each step has 15% chance of traversal, so probability at hop-k decays as `0.15^k`. At 2 hops: `2.25%`; at 3 hops: `0.34%`. **PPR almost never reaches beyond 2-3 hops from seeds.**
- `PPR_TOP_N = 200` (`config.py:462`) — hard cap on candidate pool. With 758 scope signals + 595 entities = ~1,353 PPR-eligible nodes, only 200 (14.8%) enter the jury pool.

**Graph construction** (`graph.py:266-305`) — what edges PPR actually uses:

```python
def _PPR_EDGE_OK(et):
    if et in ("MENTIONS", "SHARED_ENTITY") or et.startswith("REL_"):
        return True
    return bool(config.PPR_ADMIT_WEAK_EDGES) and et in ("REFERENCES", "SIMILAR_TO", "TEMPORAL_NEAR")
    # graph.py:29-34
```

With `PPR_ADMIT_WEAK_EDGES=0` (default): only MENTIONS (trust 0.7), SHARED_ENTITY (trust 0.9), REL_* (trust 0.8). REFERENCES/SIMILAR_TO/TEMPORAL_NEAR edges **do not exist** in the graph anyway (0 materialized; §3b deferred).

**Hub-penalty calculation** (`graph.py:285-294`):
```python
hub = max(deg.get(f, 1), deg.get(t, 1))
w = base / ((1.0 + math.log(1 + hub)) ** hubp)  # hubp=PPR_HUB_PENALTY=1.0
```

For the mega-hub entities:

| Entity | Degree (source_count) | Base trust (MENTIONS) | Hub penalty divisor | Final weight |
|--------|-----------------------|-----------------------|---------------------|--------------|
| promo-code | 1,137 | 0.7 | 8.037 | **0.0871** |
| v2.2.0 | 797 | 0.7 | 7.69 | **0.0910** |
| checkout_failed | 208 | 0.7 | 6.04 | **0.116** |
| low-degree (deg=5) | 5 | 0.7 | 2.79 | **0.251** |

The hub penalty reduces cross-integration traversal through key entities by ~8-10x versus low-degree entities. PPR mass reaches Slack/Confluence via promo-code with weight 0.087 instead of 0.7 — severely attenuated propagation.

#### `ppr_recall()` (line 45-75) — the per-subquestion merging

```python
def ppr_recall(kg, scope, top_n=None):
    top_n = top_n or config.PPR_TOP_N   # 200
    agg = {}
    for sq in scope["per_subq"]:
        ranked = run_ppr(kg, sq["seeds"], top_n)
        mx = max((s for _, s in ranked), default=0.0) or 1.0
        for nid, s in ranked:
            agg[nid] = agg.get(nid, 0.0) + (s / mx)   # normalized sum
    # force anchors into the pool even if PPR ranked them low
    for nid, w in (scope.get("seeds") or {}).items():
        if nid in kg.g and nid not in agg:
            agg[nid] = 0.0    # line 66 — anchors at score=0.0
    pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]  # line 67 — HARD CAP
    # WIDE: append lens-universe at score=0.0 (appended after the slice, not before)
    if config.RECALL_WIDE:
        univ = scope.get("recall_universe") or set()
        have = {nid for nid, _ in pool}
        pool = pool + [(nid, 0.0) for nid in univ if nid in kg.g and nid not in have]
    return pool, per_preview
```

**Critical bug in forced-anchor guarantee (line 64-67):**
Anchors not already ranked by PPR get `score=0.0`. But `pool = sorted(agg)[:200]` slices at 200. If 200+ nodes already have PPR score > 0.0 (guaranteed when 758 signals + 595 entities are in the PPR graph), **all forced-anchor additions at score=0.0 are cut off by the [:200] slice**. The forced-anchor "guarantee" only applies when the PPR graph has fewer than 200 reachable nodes — which never happens here.

**WIDE path (lines 71-74):** WIDE universe signals are appended after the sorted top-200 slice. They then go to `investigate_all.py` for scoring, but in the WIDE path the pre-filter also takes `RECALL_PREFILTER_TOPK=200` top-by-cosine signals — an additional 200-slot cap even in WIDE mode.

#### `frontier()` (line 78-113) — R6 expansion after jury

```python
def frontier(kg, survivors, suggest_next, exclude, k=FRONTIER_TOP_K, allowed_signals):
    for s in survivors:
        for nbr, e in kg.neighbors(sid):
            if allowed_signals is not None and kg.is_signal(nbr) and nbr not in allowed_signals:
                continue   # frontier fidelity — line 95-96
            score[nbr] = score.get(nbr, 0.0) + rel * graph.edge_trust(e.get("edge_type", ""))
```

**`FRONTIER_STAY_IN_SCOPE=1` (default, config.py:516):** `allowed_signals = scope_signal_ids`. Frontier expansion cannot exit the entered topic scope. For the checkout umbrella with 758 in-scope signals, this means frontier CAN reach slack/confluence/figma/notion/gdrive signals IF:
1. They are in `scope_signal_ids` (they are — 40+48+33+26+40=187 of them)
2. Survivors have enough neighbors pointing to them
3. The frontier fires at all (`len(survivors) < FRONTIER_MIN_SURVIVORS=8`)

**Frontier trigger threshold (`investigate_all.py:27`):** `FRONTIER_MIN_SURVIVORS = 8` is hardcoded (not in config.py). With sentry having 88 members in the checkout umbrella, even a 10% jury pass rate yields ~8-9 sentry survivors, meeting the threshold and preventing frontier expansion entirely.

---

### 2c. `score.py` — Deterministic Relevance Scoring (R5a)

**Module:** `brain/read/score.py`  
**Entry:** `score_nodes()` at line 51

```python
def score_nodes(query, query_emb, node_ids, kg):
    _try_load_reranker()
    if not node_ids:
        return {}
    if _kind == "cross-encoder":
        pairs = [(query, kg.node_text(nid, 512)) for nid in node_ids]
        raw = _reranker.compute_score(pairs, normalize=True)
        return {nid: round(float(s), 4) for nid, s in zip(node_ids, raw)}
    # cosine (default) — deterministic numpy over stored vectors
    return {nid: round(max(0.0, kg.cosine_to(query_emb, nid)), 4) for nid in node_ids}
```

**Default path (`JURY_SCORER="cosine"`):** single dot product of the stored node embedding vs. the query embedding computed once in `scope()`. Zero ML inference at this stage.

**The embedding used:**
- For T/H route signals: their `signal_clean.embedding` (stored from EmbeddingGemma at pipeline build time)
- For S route signals: `embed_text` from `brain/enrich.py` — a templated sentence from `structured_fields`, e.g., `"stripe charges. failed, 4900, promo-code, SAVE20 promo order"` — also embedded with EmbeddingGemma

**Pre-filter gate (`investigate_all.py:218-219`):**
```python
jury_ids = ([nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]
            if config.JURY_PREFILTER else list(node_ids))
```
`JURY_SCORE_FLOOR=0.45` (`config.py:456`). Nodes below 0.45 cosine are **never sent to the jury** — they are permanently dropped. Only nodes that cleared the PPR top-200 AND score ≥ 0.45 reach the jury.

**What scores for structured signals:** Stripe's `embed_text` like `"stripe charges. failed, 4900, promo-code"` embeds near "stripe charges" and "promo-code" terms in 768-d space. The query `"why are checkouts dropping?"` embeds near "checkout", "drops", "why". The cosine between these depends on whether EmbeddingGemma's 768-d space brings "stripe charges failed" close to "checkout dropping" — measured separation in the spec indicates relevant nodes score 0.55-0.68, suggesting stripe signals *would* pass the 0.45 floor. **But they must first survive the PPR_TOP_N=200 cut before they even get scored.**

---

## 3. AI vs ML Split

| Stage | Module | AI / ML / Code | What decides |
|-------|--------|----------------|--------------|
| R2 scope — topic entry | `scope.py` | ML (cosine) | Which topics are entered |
| R3 anchors — seed selection | `scope.py:_anchors_for` | ML (cosine) | Which nodes seed PPR |
| recall_universe build | `recall_universe.py` | ML (cosine, BFS) | Wide recall candidates (OFF by default) |
| R4 PPR — candidate recall | `ppr.py:ppr_recall` | ML (networkx PPR) | Which 200 nodes reach the jury |
| R5a score — relevance | `score.py:score_nodes` | ML (numpy cosine) | Deterministic score per candidate |
| R5c reduce — gate | `reduce.py:reduce` | Code (arithmetic) | ml≥0.45 AND consensus≥2/3 AND span |
| R6 frontier | `ppr.py:frontier` | ML (mini-PPR) | Next-wave seeds (fires only if survivors < 8) |

**No AI (LLM) in the recall or scoring stages.** PPR is pure graph algorithm; score is pure numpy. The LLM does not touch traversal until R5b jury (which reads only what PPR + score already selected).

---

## 4. Every Hardcoded Parameter

| Parameter | Value | File:line | What it controls |
|-----------|-------|-----------|-----------------|
| `RECALL_WIDE` | `0` (OFF) | `config.py:662` | Gate for 5-lens wide recall universe |
| `RECALL_ENTITY_HOPS` | `2` | `config.py:663` | BFS depth from anchor entities in wide recall |
| `RECALL_ENTITY_MAX` | `1500` | `config.py:664` | Cap on entity-neighborhood lens |
| `RECALL_TIME_WINDOW_H` | `72` | `config.py:665` | ±72 hours around anchor timestamps |
| `RECALL_TIME_MAX` | `800` | `config.py:666` | Cap on time-window lens |
| `RECALL_TEXT_K` | `200` | `config.py:667` | Top-K by cosine in text lens |
| `RECALL_TEXT_MIN_COSINE` | `0.45` | `config.py:668` | Floor for text lens (same as jury floor) |
| `RECALL_REF_MAX` | `400` | `config.py:669` | Cap on literal reference lens |
| `RECALL_UNIVERSE_MAX` | `5000` | `config.py:670` | Cap on entire wide recall universe |
| `RECALL_PREFILTER_TOPK` | `200` | `config.py:671` | Additional cap for WIDE+PREFILTER path |
| `RECALL_FRONTIER_LOOSEN` | `0` (OFF) | `config.py:673` | WIDE+loosen: frontier expands over universe |
| `RECALL_EVENT_REANCHOR` | `0` (OFF) | `config.py:674` | Events scan uses anchor time window |
| `PPR_ALPHA` | `0.85` | `config.py:461` | PPR restart probability (very local traversal) |
| `PPR_TOP_N` | `200` | `config.py:462` | Hard candidate pool cap |
| `PPR_HUB_PENALTY` | `1.0` | `config.py:463` | Hub-dampening exponent: weight/(1+ln(1+deg))^1 |
| `PPR_ADMIT_WEAK_EDGES` | `0` (OFF) | `config.py:686` | Admit REFERENCES/SIMILAR_TO/TEMPORAL_NEAR to PPR |
| `EDGE_TRUST["SHARED_ENTITY"]` | `0.9` | `config.py:480` | Highest-trust edge (admitted to PPR) |
| `EDGE_TRUST["REL_"]` | `0.8` | `config.py:480` | REL_* edges (admitted to PPR) |
| `EDGE_TRUST["MENTIONS"]` | `0.7` | `config.py:480` | Signal→entity edges (admitted to PPR) |
| `EDGE_TRUST["SIMILAR_TO"]` | `0.5` | `config.py:481` | NOT admitted (default OFF) |
| `EDGE_TRUST["TEMPORAL_NEAR"]` | `0.4` | `config.py:481` | NOT admitted (default OFF) |
| `FRONTIER_MIN_SURVIVORS` | `8` | `investigate_all.py:27` | Hardcoded in file, NOT in config.py |
| `FRONTIER_WAVES` | `3` | `config.py:464` | Max expansion loops |
| `FRONTIER_TOP_K` | `6` | `config.py:465` | Consensus next-hop seeds |
| `FRONTIER_STAY_IN_SCOPE` | `1` (ON) | `config.py:516` | Block frontier from leaving topic scope |
| `SCOPE_TOP_TOPICS` | `3` | `config.py:468` | Max topics entered |
| `SCOPE_TOP_ANCHORS` | `8` | `config.py:469` | Seed entity/signal nodes per sub-question |
| `SCOPE_MIN_TOPIC_COSINE` | `0.35` | `config.py:470` | Floor to enter a topic |
| `JURY_SCORE_FLOOR` | `0.45` | `config.py:456` | ML cosine floor for jury admission |
| `JURY_PREFILTER` | `1` (ON) | `config.py:501` | Drop below-floor nodes before jury |
| `JURY_SCORER` | `"cosine"` | `config.py:450` | Default scorer (EmbeddingGemma cosine) |
| `READ_CRITIC` | `0` (OFF) | `config.py:691` | Gap-fill critic loop after jury |
| `READ_DROP_TRACE` | `0` (OFF) | `config.py:689` | Per-node drop diagnostics |

---

## 5. How the System Scopes and Traverses (end-to-end)

```
Query "why are checkouts dropping?"
│
│ R2 scope.py:76
├─ embed(query) → query_emb (768d)
├─ kg.topk_topics(query_emb, k=9) → ranked topics by cosine
│  "Failed Checkout Validatepromocode" umbrella cosine ≈ 0.88 → entered (≥ SCOPE_MIN=0.35)
│  3 topics entered (SCOPE_TOP_TOPICS=3)
│  umbrella → expand to 22 subtopics → 758 member signals (scope_signal_ids)
│
│ R3 scope.py:55 _anchors_for()
├─ kg.topk_entities(query_emb, k=8) → [promo-code, v2.2.0, checkout_failed, ...]
├─ kg.topk_signals(query_emb, k=8, restrict=scope_signal_ids) → top-8 cosine within 758
│  These become seeds {node_id: cosine*1.1 (entity) or cosine (signal)}
│  Per sub-question: 5 sub-questions × 8 seeds = up to 40 seeds (with overlap)
│
│ recall_universe.build() → RECALL_WIDE=0: returns scope_signals unchanged
│  No wide recall. Universe = 758 signals exactly.
│
│ R4 ppr.py:45 ppr_recall()
├─ For each of 5 sub-questions: run_ppr(seeds, top_n=200)
│  kg.g has ~1353 nodes (758 signals + 595 entities) with:
│    - MENTIONS edges (trust 0.7, hub-penalized)  
│    - SHARED_ENTITY edges (trust 0.9, hub-penalized)
│    - REL_* edges (trust 0.8, hub-penalized)
│    - NO REFERENCES/SIMILAR_TO/TEMPORAL_NEAR (0 materialized)
│  networkx.pagerank(alpha=0.85, personalization=seeds) → full PPR over 1353 nodes
│  Returns top-200 by PPR score
│  Merge per-subq: agg[nid] += score/max_score (nodes relevant to multiple subqs float up)
│  Force anchors at 0.0 IF not already in agg [BUT: if 200+ nodes already have score>0, anchors get cut off]
│  pool = sorted(agg)[:200] — HARD CAP — sentry(88)+amplitude(62)+mixpanel(62) dominate
│
│ R5a score.py:51 score_nodes()
├─ {nid: cosine(query_emb, node_emb)} for all 200 pool nodes
│  JURY_PREFILTER=ON: drop nid if cosine < 0.45
│  ~140-160 nodes pass the floor → go to jury
│
│ R5b jury — LLM swarm on ~140-160 candidates
│
│ R5c reduce — ml≥0.45 AND consensus≥2/3 AND span → ~15-40 survivors
│
│ R6 frontier ppr.py:78 frontier()
│  len(survivors) < FRONTIER_MIN_SURVIVORS=8? — WITH SENTRY ALONE GIVING 8+ SURVIVORS: NO
│  → Frontier NEVER fires for this query
│  (Even if it fired: allowed_signals=scope_signal_ids, so slack/confluence/figma ARE reachable)
│  (But frontier only adds 80 new candidates from survivors' neighbors — late and thin)
```

---

## 6. Concrete Gaps: Where the 259-Signal / 5-Source Under-Reach Happens

### Gap G1: PPR_TOP_N=200 Bottleneck (primary cause)

**The audit found:** 5 sources holding 259 relevant signals (slack=52, confluence=63, figma=50, notion=45, gdrive=49) were never surfaced.

**Measured reality:** These 5 integrations have 187 signals in the checkout umbrella scope (slack=40, confluence=48, figma=33, notion=26, gdrive=40). They ARE in scope. But they compete for 200 PPR slots against:
- sentry: 88 signals, 1,291 SHARED_ENTITY edges (most connected)
- mixpanel: 62 signals, 568 SHARED_ENTITY edges
- amplitude: 62 signals, 677 SHARED_ENTITY edges
- posthog: 47 signals, 596 SHARED_ENTITY edges
- github: 51 signals, 1,192 SHARED_ENTITY edges

Sentry+mixpanel+amplitude+posthog+github = 310 signals with high PPR connectivity. They crowd out the 200 PPR slots before slack/confluence/figma/notion/gdrive receive meaningful probability mass.

**Root cause at code level:** `ppr.py:67` — `pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]` with `top_n=200`. No diversity guarantee or per-integration quota.

### Gap G2: Frontier Never Fires

**Mechanism:** `investigate_all.py:272` — `while len(red["survivors"]) < FRONTIER_MIN_SURVIVORS or (_loosen and wave == 1)`. With sentry providing 88 in-scope signals and even a 10% jury pass rate, ~8-9 sentry survivors meet the threshold immediately. The frontier only fires for true zero-evidence queries, not for well-covered but under-diverse ones.

**Code:** `FRONTIER_MIN_SURVIVORS = 8` at `investigate_all.py:27` — hardcoded constant, not in config.py.

### Gap G3: PPR Hub Penalty Crushes Cross-Integration Paths

**Mechanism:** `graph.py:288-294`. promo-code entity (degree=1,137) gets edge weight `0.7/8.037 = 0.0871`. This is an 8x reduction versus a low-degree entity. PPR probability mass flowing through promo-code to reach slack/confluence signals is attenuated 8x per hop.

**Result:** Even though 387 SHARED_ENTITY edges connect slack signals to the rest of the graph, PPR mass reaching those slack nodes via promo-code or v2.2.0 is effectively negligible in the top-200 ranking.

### Gap G4: RECALL_WIDE Default-OFF Means No Fix Path is Active

All 5 lenses in `recall_universe.py` that would bypass the PPR bottleneck are behind `RECALL_WIDE=0`:
- `_lens_entity` with 2 hops from anchor entities would reach ALL integrations via promo-code (1,137 signals across all tools mentioning it)
- `_lens_text` global cosine kNN would surface top-200 by cosine regardless of PPR rank

**Code:** `recall_universe.py:119-120` — `if not config.RECALL_WIDE: return set(scope_signals), {}`. The function returns immediately for default invocations.

### Gap G5: Stripe Revenue Impact Missing

**Mechanism:** Stripe has only 31 SHARED_ENTITY edges (lowest of all 18 integrations) and all signals are route-S (structured, no rich text). Stripe signals:
1. Rarely become PPR seeds (low cosine from templated `embed_text` to narrative query)
2. Are poorly connected via SHARED_ENTITY (31 edges total vs sentry's 1,291)
3. If they make it to `score.py`, they depend on embed_text cosine to pass 0.45 floor
4. Even if they pass score, they still need jury consensus with a 1,200-char text budget — the juror sees a templated field dump, not a clear narrative

**Cross-block:** R5.5 `events.py` coherence gate requires `survivor_cosine ≥ 0.38 OR shared_entity`. If Stripe signals are not PPR survivors, the coherence gate blocks them from the event scan too — a second exclusion.

### Gap G6: GitHub Commits Under-Reach (3/51 surfaced)

51 GitHub signals ARE in the checkout umbrella scope. They have 1,192 SHARED_ENTITY edges. But:
1. Sub-question seeds for "what deploy touched checkout?" would cosine-match github commits... but from within the 758-scope signals, the top-8 cosine may also include sentry/jira/confluence signals that score similarly for deploy-related sub-questions
2. PPR alpha=0.85 is very local. GitHub commits connected to promo-code entity get attenuated by the hub penalty (0.0871x)
3. The 200-slot cap fills with sentry/amplitude/mixpanel first — github's 51 signals compete for remaining slots

### Gap G7: Forced-Anchor Guarantee Broken at Scale

**Code:** `ppr.py:63-67`:
```python
for nid, w in (scope.get("seeds") or {}).items():
    if nid in kg.g and nid not in agg:
        agg[nid] = 0.0           # score=0.0 for unreached anchors
pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]  # 200-slot slice
```
With 758 signals + 595 entities in PPR, there will always be 200+ nodes with PPR score > 0. Anchors added at 0.0 are guaranteed to fall outside the [:200] slice. The comment at line 63 ("make sure the literal anchors are in the pool even if PPR ranked them low") does not hold when PPR graph has more than `PPR_TOP_N` nodes with nonzero score.

---

## 7. Design Gaps Requiring Change

### D1 — PPR_TOP_N=200 is Too Small for a 758-Signal Scope (Critical)

**Current behavior:** 14.8% of eligible nodes reach the jury pool. High-connectivity integrations dominate.  
**Needed:** Either increase `PPR_TOP_N` (e.g., to 600+), or add per-integration diversity quota in the pool construction, or replace the top-N slice with a diversity-aware selection.  
**Redesign location:** `ppr.py:67` and `config.py:PPR_TOP_N`.

### D2 — FRONTIER_MIN_SURVIVORS=8 Prevents Diversity Expansion (Critical)

**Current behavior:** Frontier fires only when survivors < 8. Since sentry alone can produce 8+ survivors, the frontier never runs on well-covered but integration-narrow results.  
**Needed:** A separate per-integration coverage check (not total survivor count) as the frontier trigger. E.g., trigger if any integration has 0 survivors despite having in-scope signals.  
**Redesign location:** `investigate_all.py:27` and the frontier trigger logic at line 272.

### D3 — RECALL_WIDE Default-OFF Leaves No Escape Valve (High)

**Current behavior:** All 5 recovery lenses are disabled by default. When PPR misses an integration, nothing recovers it.  
**Needed:** Enable at minimum `_lens_entity` (entity-neighborhood 2-hop) and `_lens_text` (global cosine kNN) by default, or fold them into the main path without a feature flag.  
**Redesign location:** `recall_universe.py:119` and `config.py:RECALL_WIDE`.

### D4 — Hub Penalty Blocks Cross-Integration Traversal (Medium)

**Current behavior:** Mega-hub entities (promo-code: 1,137 degree) get weight 0.087 — 8x reduction. PPR mass barely reaches integrations that share only hub entities with seeds.  
**Needed:** Softer hub penalty (e.g., `PPR_HUB_PENALTY=0.5` reduces penalty from 8x to 3x), or routing to hub entities differently (e.g., bypass hub penalty for the entity→signal direction to allow discovery while keeping signal→entity direction penalized).  
**Redesign location:** `graph.py:285-294` and `config.py:PPR_HUB_PENALTY`.

### D5 — No Integration Diversity in Score/Pool Selection (Medium)

**Current behavior:** `score.py` scores all pool nodes uniformly — no per-integration quota or diversity boost.  
**Needed:** After scoring, ensure each in-scope integration gets a minimum representation (e.g., top-3 by cosine per integration) before the jury. This prevents sentry/mixpanel from monopolizing the 140 jury slots.  
**Redesign location:** `investigate_all.py:218-226` (pre-filter stage).

### D6 — Stripe/Structured-Signal Specific Path Needed (Medium)

**Current behavior:** Route-S structured signals depend entirely on PPR connectivity (low for Stripe: 31 SHARED_ENTITY edges) and cosine scoring (templated embed_text vs. narrative query).  
**Needed:** A structured-telemetry lane that bypasses PPR rank for the top telemetry integrations (stripe/amplitude/mixpanel/posthog) when the query is about impact. This is partially addressed by R5.5 events.py, but events.py is blocked by the coherence gate requiring survivors.  
**Redesign location:** `events.py` coherence gate and/or a direct Stripe recall lane not gated on survivor presence.

### D7 — Deferred §3b Edges Absent From Graph (Structural, Not a Code Bug)

**Current behavior:** REFERENCES (0 edges), SIMILAR_TO (0 edges), TEMPORAL_NEAR (0 edges) do not exist. PPR cannot traverse commit→issue or event-spike→deploy temporal chains.  
**Needed:** Write the §3b deferred edges (`brain/config.py:WRITE_DEFERRED_EDGES=0` → must be flipped). Until then, PPR cannot traverse commit-to-issue or temporal chains.  
**Note:** Materializing these edges requires touching the WRITE path — out of scope for read-path redesign but must be noted as a prerequisite for certain traversal improvements.

---

## 8. Summary Table: The Under-Reach Causal Chain

```
758 signals in scope (checkout umbrella)
    ↓
PPR from cosine-seeded anchors (sentry/jira/confluence score highest)
    ↓
Hub penalty: promo-code entity weight = 0.0871 (8x reduction)
    ↓
PPR_TOP_N=200 cap: sentry(88)+mixpanel(62)+amplitude(62)+posthog(47)+github(51)=310 high-connectivity signals crowd the 200 slots
    ↓
slack(40)/confluence(48)/figma(33)/notion(26)/gdrive(40) = 187 signals GET ZERO PPR SLOTS
    ↓
score.py never runs on those 187 signals (not in the 200-node pool)
    ↓
jury never sees them
    ↓
Frontier: survivors from sentry ≥ 8 → FRONTIER_NEVER_FIRES
    ↓
RECALL_WIDE=OFF → no fallback lens path
    ↓
259 relevant signals never surface
```

---

## 4-Line Summary of Biggest Issues

1. **PPR_TOP_N=200 is too small:** 758 in-scope signals + 595 entities compete for 200 pool slots; sentry/mixpanel/amplitude (310 high-connectivity signals) crowd out slack/confluence/figma/notion/gdrive entirely — these 187 in-scope signals are permanently excluded by a single integer cap (`ppr.py:67`, `config.py:462`).

2. **Frontier trigger is wrong metric:** `FRONTIER_MIN_SURVIVORS=8` (`investigate_all.py:27`, hardcoded) fires on total survivor count, not integration diversity — sentry alone exceeds the threshold, permanently blocking the one expansion mechanism that could recover the missed integrations.

3. **RECALL_WIDE=OFF by default disables the only true escape valve:** all 5 grounded lenses in `recall_universe.py` that would bypass PPR rank — including entity-neighborhood BFS that would reach all integrations via promo-code (1,137 connections) and global cosine kNN — are gated behind a feature flag that is off in production (`config.py:662`).

4. **Hub penalty + absent §3b edges destroy cross-integration traversal:** the promo-code mega-hub (1,137 degree) gets edge weight 0.087 — 8x below a low-degree entity — and REFERENCES/SIMILAR_TO/TEMPORAL_NEAR edges (0 materialized) leave PPR with only attenuated MENTIONS paths to cross integrations; Stripe has only 31 SHARED_ENTITY edges total, making it structurally unreachable via PPR regardless of query relevance.
