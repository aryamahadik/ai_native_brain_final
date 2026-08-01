"""RETRIEVAL BENCHMARK for the web lane — measure the thing that actually failed.

    python3 -m tools.bench_websearch                 # all arms, full query set
    python3 -m tools.bench_websearch --arms baseline,full --limit 8
    python3 -m tools.bench_websearch --queries spec  # one class only

WHY THIS SHAPE. The incident that motivated the rebuild was not a bad answer written from good
evidence — it was a good-faith answer written from twelve SEO pages, with zero authoritative sources
in the evidence set. So the primary metric here is the COMPOSITION OF THE EVIDENCE, measured before
any model writes anything. That follows BrowseComp-Plus's design principle: freeze everything except
the retriever, and you can attribute a change to retrieval rather than to the agent's mood. A pure-
retrieval metric is also deterministic, needs no LLM, costs nothing, and is reproducible — which is
what makes it usable as a regression gate rather than a one-off study.

WHAT IT DOES NOT MEASURE, said plainly rather than left to be discovered:
  · Answer correctness. That needs labelled answers and an LLM judge, and an LLM judge on ~30
    queries has a variance band wide enough to swallow every effect measured here (this codebase has
    already been burned by exactly that — §0bn tuned on judge noise for four iterations). Retrieval
    composition is the honest, load-bearing half.
  · Recall against a complete relevance set. There is no frozen corpus here; the live web changes
    under the measurement. Numbers move between runs — compare ARMS WITHIN A RUN, never a number
    today against a number from last week.
  · Whether an authoritative source was actually USED by the answer. That is the next layer up.

ARMS
  baseline  — today's shipped behaviour: RRF order, cross-encoder rerank, no authority.
  authority — + authority blending and the first-party floor (ranking only).
  full      — + query shaping and the primary-source `site:` lane (retrieval as well as ranking).
"""
import argparse
import json
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter

sys.path.insert(0, ".")

from webtool import config, queryplan, rerank, sources, verify   # noqa: E402

GOOD_TIERS = ("first_party", "official", "reference", "news")
BAD_TIERS = ("content_farm", "aggregator")

# ── the query set ────────────────────────────────────────────────────────────────────────────
# Hand-written to cover the failure CLASSES, not to be easy. Each carries the class it probes so a
# regression can be attributed to a kind of question rather than to an average.
QUERIES = [
    # spec/rate — the incident class: a first-party source exists and must be reached
    ("spec", "FedEx ground shipping rates 2026"),
    ("spec", "USPS priority mail commercial pricing"),
    ("spec", "UPS ground dimensional weight divisor"),
    ("spec", "Anthropic Claude API pricing per million tokens"),
    ("spec", "Stripe payment intents API documentation"),
    ("spec", "PostgreSQL REINDEX CONCURRENTLY documentation"),
    ("spec", "Cloudflare Workers CPU time limits"),
    ("spec", "AWS S3 storage class pricing"),
    # no-entity — the hard case: the user names no organisation, so nothing is first-party.
    # Ranking cannot fix these; only query planning can. Kept in the set precisely because it is
    # where the system is weakest, and an eval that hides its weak class is worthless.
    ("no_entity", "cheapest shipping carrier for t-shirts small business 2026"),
    ("no_entity", "best CRM software for startups"),
    ("no_entity", "fastest way to rebuild a large database index"),
    ("no_entity", "most reliable print-on-demand fulfilment service"),
    # reputation — authority must INVERT: the company is the worst source about itself
    ("reputation", "Jiffy Shirts shipping delays complaints"),
    ("reputation", "Shopify customer service problems reviews"),
    ("reputation", "FedEx lost package complaints 2026"),
    # disambiguation — a brand whose name collides with unrelated companies
    ("disambig", "Jiffy Shirts wholesale blank apparel"),
    ("disambig", "Apple quarterly earnings report"),
    # technical — primary source is a docs site, not a vendor homepage
    ("technical", "Python asyncio TaskGroup exception handling"),
    ("technical", "Kubernetes pod disruption budget semantics"),
    ("technical", "Rust tokio select cancellation safety"),
    # news/current — recency matters more than first-party
    ("news", "OpenAI latest model release announcement"),
    ("news", "US postal rate increase announcement 2026"),
]


def _searxng(query, n=10, timeout=25):
    p = {"q": query, "format": "json", "language": config.SEARCH_LANG,
         "safesearch": str(config.SAFESEARCH)}
    if config.SEARXNG_ENGINES:
        p["engines"] = config.SEARXNG_ENGINES
    url = config.SEARXNG_URL + "/search?" + urllib.parse.urlencode(p)
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            d = json.loads(r.read().decode())
    except Exception as e:                                     # noqa: BLE001
        return [], f"{type(e).__name__}: {str(e)[:80]}"
    out = []
    for x in d.get("results", [])[:n]:
        u = x.get("url") or ""
        if not u:
            continue
        out.append({"url": u, "title": x.get("title") or "", "snippet": x.get("content") or "",
                    "domain": re.sub(r"^www\.", "", urllib.parse.urlparse(u).netloc),
                    "engine": x.get("engine") or ""})
    return out, None


def run_arm(arm, query, top_k=5, pool=10):
    """One arm's EVIDENCE SET for one query — the pages it would have read."""
    queries = [query]
    notes = []
    if arm == "full":
        b = queryplan.plan(query)
        queries, notes = queryplan.apply([query], query, b)
        queries = queries[: max(1, min(3, b.max_queries))]     # bench uses a fixed small fan-out so
        #                                                        arms differ by SHAPE, not by volume

    seen, pooled = set(), []
    for q in queries:
        rs, err = _searxng(q, n=pool)
        for r in rs:
            if r["url"] not in seen:
                seen.add(r["url"])
                pooled.append(r)
        time.sleep(0.25)
    if not pooled:
        return None

    ranked = rerank.rerank(query, pooled, top_k=len(pooled))
    if arm in ("authority", "full"):
        ranked = sources.blend_rank(ranked, query)
    else:
        sources.annotate(ranked, query)                        # annotate for MEASUREMENT only
    return {"top": ranked[:top_k], "pool": ranked, "queries": queries, "notes": notes}


def score(res):
    top = res["top"]
    tiers = [r.get("authority_tier") for r in top]
    return {
        "n": len(top),
        "good": sum(1 for t in tiers if t in GOOD_TIERS),
        "bad": sum(1 for t in tiers if t in BAD_TIERS),
        "first_party": sum(1 for r in top if r.get("first_party")),
        "mean_authority": round(statistics.fmean([r.get("authority", 0.0) for r in top]), 3) if top else 0.0,
        # Did the entity's own source appear ANYWHERE in the pool? Separates a RANKING failure
        # ("it was there and we buried it") from a RETRIEVAL failure ("it was never found") —
        # the two need completely different fixes and averaging them together hides both.
        "fp_in_pool": any(r.get("first_party") for r in res["pool"]),
        "domains": len({r.get("domain") for r in top}),
        "tiers": Counter(t for t in tiers if t),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arms", default="baseline,authority,full")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--queries", default="", help="only this class (spec/no_entity/reputation/...)")
    ap.add_argument("--top-k", type=int, default=5)
    ap.add_argument("--json", default="", help="write per-query rows here")
    a = ap.parse_args()

    qs = [(c, q) for c, q in QUERIES if not a.queries or c == a.queries]
    if a.limit:
        qs = qs[: a.limit]
    arms = [x.strip() for x in a.arms.split(",") if x.strip()]

    print(f"web-search retrieval benchmark · {len(qs)} queries · arms={arms} · top_k={a.top_k}")
    print(f"backend={config.SEARXNG_URL} engines={config.SEARXNG_ENGINES or '(instance default)'}")
    probe, err = _searxng("test", n=3)
    if err or not probe:
        print(f"\n  ✗ search backend unreachable ({err or 'no results'}) — cannot benchmark.")
        return 2
    print()

    rows, agg = [], {arm: [] for arm in arms}
    for cls, q in qs:
        line = f"  [{cls:10s}] {q[:46]:48s}"
        for arm in arms:
            res = run_arm(arm, q, top_k=a.top_k)
            if not res:
                line += f" {arm}=—"
                continue
            s = score(res)
            agg[arm].append(s)
            rows.append({"class": cls, "query": q, "arm": arm, **{k: v for k, v in s.items()
                                                                  if k != "tiers"}})
            line += f" | {arm[:4]}: good={s['good']} bad={s['bad']} fp={s['first_party']}"
        print(line)

    print("\n" + "=" * 78)
    print(f"{'arm':10s} {'authoritative':>14s} {'farm/aggr':>10s} {'first-party':>12s} "
          f"{'meanAuth':>9s} {'fp reachable':>13s}")
    for arm in arms:
        ss = agg[arm]
        if not ss:
            continue
        n = sum(s["n"] for s in ss)
        print(f"{arm:10s} {sum(s['good'] for s in ss):>6d}/{n:<7d} "
              f"{sum(s['bad'] for s in ss):>10d} {sum(s['first_party'] for s in ss):>12d} "
              f"{statistics.fmean([s['mean_authority'] for s in ss]):>9.3f} "
              f"{sum(1 for s in ss if s['fp_in_pool']):>8d}/{len(ss):<4d}")

    # Per-class, because the aggregate hides the class this system is worst at.
    print("\nby class (authoritative sources in the top-k):")
    classes = sorted({r["class"] for r in rows})
    print(f"  {'class':12s}" + "".join(f"{arm:>12s}" for arm in arms))
    for c in classes:
        cells = ""
        for arm in arms:
            rr = [r for r in rows if r["class"] == c and r["arm"] == arm]
            cells += f"{sum(r['good'] for r in rr):>5d}/{sum(r['n'] for r in rr):<6d}" if rr else f"{'—':>12s}"
        print(f"  {c:12s}{cells}")

    if a.json:
        with open(a.json, "w") as f:
            json.dump(rows, f, indent=1)
        print(f"\nwrote {len(rows)} rows -> {a.json}")
    print("\nNOTE: the live web moves under this benchmark. Compare ARMS WITHIN A RUN; a number from "
          "one day is not comparable to the same number from another.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
