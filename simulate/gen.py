"""Orchestrator — allocate per-tool/per-stream counts, assign each row a correlation pool
(narrative / BAU / noise) + an initiative + an organic timestamp, build the payload, and wrap
it in the REAL ingest envelope. Writes rows to a staging JSONL (never touches the DB — that's
load.py). Deterministic given SIM_SEED.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
from datetime import timedelta

from ingest.engine import build_envelope
from brain import normalize

from . import config
from . import world as w
from .builders import BUILDERS, STREAM_META, Ctx


def _sig(payload) -> str:
    """The text the brain would key on — used to guarantee no two signals are identical."""
    return (normalize.normalized_text(payload) or normalize.structured_summary(payload) or "").strip().lower()


def _build_unique(fn, ctx: Ctx, seen: set) -> dict:
    """Build a payload whose text signature is not already used for this stream. Rebuilds with the
    advanced rng on a collision (up to a few tries). Empty-signature records (pure numeric, e.g.
    ticket_metrics) are allowed through — they have distinct ids and aren't 'duplicate text'."""
    payload = fn(ctx)
    for _ in range(5):
        s = _sig(payload)
        if not s or s not in seen:
            break
        payload = fn(ctx)   # ctx.rng has advanced → different content
    seen.add(_sig(payload))
    return payload


def _seed_for(key) -> int:
    """Process-STABLE seed (Python's built-in hash() is randomized per process)."""
    h = hashlib.md5(str(key).encode()).hexdigest()
    return config.SEED + int(h[:8], 16)


def _alloc(total: int, weights: dict) -> dict:
    """Split `total` across streams by weight; absorb rounding into the largest stream."""
    s = sum(weights.values())
    counts = {st: max(1, int(round(total * wt / s))) for st, wt in weights.items()}
    diff = total - sum(counts.values())
    if counts:
        big = max(counts, key=counts.get)
        counts[big] = max(1, counts[big] + diff)
    return counts


def _init_window(init: dict):
    lo = w._d(init.get("launch") or config.WINDOW_START) - timedelta(days=45)
    hi = w._d(init.get("resolve") or init.get("peak") or config.WINDOW_END) + timedelta(days=45)
    return w.clamp(lo), w.clamp(hi)


def _pick_pool(rng: random.Random, tier: str) -> str:
    r = config.POOL_RATIOS[tier]
    return rng.choices(["narrative", "bau", "noise"], weights=[r["narrative"], r["bau"], r["noise"]])[0]


def _row_context(rng: random.Random, integ: str, stream: str, seq: int) -> Ctx:
    tier = config.TOOL_TIER[integ]
    pool = _pick_pool(rng, tier)
    if pool == "narrative":
        init = w.pick_initiative(rng, hero_bias=0.72)
        dt = w.cluster_dt(rng, w.init_center(init), spread_days=24.0)
    elif pool == "bau":
        init = w.pick_initiative(rng, hero_bias=0.14)
        # Event tools = AMBIENT app usage → spread window-wide (the app is used every day, all
        # window long); only launch spikes (narrative) cluster. Work tools (dev/ops/docs) legitimately
        # cluster inside an initiative's active window, so keep that.
        if tier == "event":
            dt = w.rand_dt(rng)
        else:
            lo, hi = _init_window(init)
            dt = w.rand_dt(rng, lo, hi)
    else:  # noise
        init = None
        dt = w.rand_dt(rng)
    return Ctx(rng=rng, integ=integ, stream=stream, pool=pool, init=init, dt=dt, seq=seq)


def generate(write=True, verbose=True, use_llm=True) -> list[dict]:
    from .text import PROSE
    PROSE.reset()   # clear the per-run uniqueness guard
    if use_llm and config.PROSE_ENABLED:
        from . import prose_llm
        counts = prose_llm.install()
        if verbose:
            print("[prose] LLM pool installed:", counts)
    rows: list[dict] = []
    per_tool = {}
    for integ, total in config.TOOL_TOTALS.items():
        weights = config.STREAM_WEIGHTS[integ]
        counts = _alloc(total, weights)
        per_tool[integ] = counts
        for stream, n in counts.items():
            key = (integ, stream)
            fn = BUILDERS.get(key)
            if not fn:
                raise RuntimeError(f"no builder for {key}")
            pk, cursor = STREAM_META[key]
            meta = {"primary_key": pk, "cursor_field": cursor}
            rng = random.Random(_seed_for(key))
            seen: set = set()
            for i in range(n):
                ctx = _row_context(rng, integ, stream, i)
                payload = _build_unique(fn, ctx, seen)
                env = build_envelope(payload, integ, stream, config.CONNECTION_ID, meta,
                                     sync_run_id="whoop_sim")
                rows.append(env)
        if verbose:
            print(f"  {integ:11} {total:5}  " + " ".join(f"{s}={c}" for s, c in counts.items()))
    if verbose:
        print(f"TOTAL rows: {len(rows)}")
    if write:
        os.makedirs(os.path.dirname(config.STAGING_FILE), exist_ok=True)
        with open(config.STAGING_FILE, "w") as f:
            for r in rows:
                f.write(json.dumps(r, default=str) + "\n")
        if verbose:
            print(f"staged → {config.STAGING_FILE}")
    return rows


if __name__ == "__main__":
    import sys
    print("WHOOP world:", json.dumps(w.summary()))
    generate(write="--dry-run" not in sys.argv)
