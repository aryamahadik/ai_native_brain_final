"""LLM prose layer — batched, cached, quality-boost for the NARRATIVE pool.

One batched call per initiative (+ a noise bucket) produces a bundle of realistic, on-story text
items (issue titles/bodies, PR descriptions, support tickets, chat lines, doc bodies) via
brain.llm_core (DeepSeek→Nemotron). Cached to disk keyed on (init_id, seed) so re-runs cost 0
tokens. The deterministic layer (text.py) fills BAU/noise and any overflow, so this is purely
additive — the pipeline works with SIM_PROSE=0.
"""
from __future__ import annotations

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config
from . import world as w
from .text import PROSE

_SURFACES = ["work_items", "pull_requests", "support", "chats", "docs"]


def ensure_env():
    """Load .env keys if a standalone run hasn't (llm_core reads env lazily)."""
    from brain import provider as _provider          # the ONE provider registry
    if os.environ.get(_provider.KEY_ENV) or os.environ.get("OPENROUTER_API_KEY"):
        return
    env = Path(config.__file__).resolve().parents[1] / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _counts(init: dict | None) -> dict:
    """Per-surface item counts, scaled by importance so heroes/noise get big unique pools."""
    if init is None:
        return {"work_items": 50, "pull_requests": 22, "support": 55, "chats": 70, "docs": 18}
    if init.get("hero"):
        return {"work_items": 25, "pull_requests": 12, "support": 25, "chats": 35, "docs": 8}
    return {"work_items": 14, "pull_requests": 7, "support": 10, "chats": 18, "docs": 6}


def _variants(init: dict | None) -> int:
    """More variants (distinct-seed calls) for the high-demand buckets → more unique items.
    Noise stays at 1 (its bundle is already the largest per call; more variants time out)."""
    if init is None:
        return 1
    return 3 if init.get("hero") else 1


def _prompt(init: dict | None, c: dict) -> str:
    ctx_lines = [
        "You are generating realistic INTERNAL company data for WHOOP — the wearable health/fitness "
        "band company (screen-less wrist strap; subscription; tracks Sleep, Recovery, Strain, HRV, "
        "recent launches: WHOOP 5.0/MG May 2025, Advanced Labs blood testing Sep 2025, Healthspan/"
        "WHOOP Age, the Feb 2026 heart-rate algorithm fix).",
        "Write text exactly as WHOOP employees and members would write it in their tools — concise, "
        "specific, real WHOOP vocabulary. NO placeholders, NO lorem ipsum, NO markdown headers in titles.",
        "CRITICAL: every single item must be UNIQUE — different wording, different specific detail "
        "(a specific metric, member, build, symptom, date). Do NOT repeat phrasings across items.",
    ]
    if init:
        ctx_lines += [
            f"\nThese items all belong to this WHOOP workstream/initiative:",
            f"  Title: {init['title']}",
            f"  Team: {init['team']}  ·  Kind: {init['kind']}",
            f"  Keywords: {', '.join(init.get('keywords', []))}",
            f"  App/firmware versions: {', '.join(init.get('versions', []) or ['current'])}",
            f"  Error types: {', '.join(init.get('errors', []) or ['n/a'])}",
            "Reference these naturally; each item should highlight a DIFFERENT aspect.",
        ]
        support_hint = ("member-facing complaints/questions about this exact issue"
                        if init.get("kind") in ("flagship", "quality", "growth")
                        else "member support tickets only loosely related (mostly generic)")
    else:
        ctx_lines += [
            "\nThese are GENERIC day-to-day items NOT tied to any single big launch — routine "
            "engineering backlog, ops chatter, and ordinary member support (billing, sizing, sync, "
            "shipping, cancellation, app bugs). Plausible, mundane, de-correlated, and each DISTINCT.",
        ]
        support_hint = "ordinary, varied member support tickets"
    ctx_lines += [
        "\nReturn ONE JSON object with these keys (each an array of DISTINCT objects):",
        f'  "work_items": {c["work_items"]} × {{"title","body"}} — Jira/Linear engineering issues (bug/story/task).',
        f'  "pull_requests": {c["pull_requests"]} × {{"title","body"}} — GitHub/GitLab PR title + What/Why/Testing body.',
        f'  "support": {c["support"]} × {{"title","body"}} — {support_hint}. title=subject, body=member message.',
        f'  "chats": {c["chats"]} × {{"body"}} — short Slack/Teams one-liners (incident, standup, questions).',
        f'  "docs": {c["docs"]} × {{"title","body"}} — Notion/Confluence docs (PRD/RFC/Postmortem/Runbook), 3-6 sentences.',
        "Keep bodies 1-4 sentences (docs up to 6). Output ONLY the JSON object.",
    ]
    return "\n".join(ctx_lines)


def _gen_one(job) -> dict | None:
    init, variant = job
    from brain import llm_core
    key = (init or {}).get("id", "_noise")
    try:
        # reasoning_effort='none' REQUIRED (llm_core raises other levels to MAX → burns budget →
        # truncated JSON). Distinct seed per variant → distinct items. Generous max_tokens.
        data = llm_core.call_llm_json(
            [{"role": "user", "content": _prompt(init, _counts(init))}],
            max_tokens=16000, reasoning_effort="none", seed=config.SEED + 101 * variant,
            temperature=0.85, timeout=180)
    except Exception as e:
        print(f"  [prose] {key} v{variant}: LLM error {type(e).__name__}", flush=True)
        return None
    if not isinstance(data, dict):
        print(f"  [prose] {key} v{variant}: bad JSON", flush=True)
        return None
    return {"init": key, "variant": variant, "data": data}


def build_pool(force: bool = False) -> dict:
    """Return {surface -> [ {init, title, body} ]}, building/caching per (initiative, variant)."""
    ensure_env()
    os.makedirs(config.PROSE_CACHE, exist_ok=True)
    targets = list(w.INITIATIVES) + [None]   # None = the noise bucket
    jobs, blobs = [], []   # blobs = list of (init_key, data)
    for init in targets:
        key = (init or {}).get("id", "_noise")
        for variant in range(_variants(init)):
            cf = Path(config.PROSE_CACHE) / f"{config.SEED}_{key}_v{variant}.json"
            if cf.exists() and not force:
                try:
                    blobs.append((key, json.loads(cf.read_text())))
                    continue
                except Exception:
                    pass
            jobs.append((init, variant))

    if jobs:
        print(f"[prose] generating {len(jobs)} bundles via LLM (this can take a few min) …", flush=True)
        with ThreadPoolExecutor(max_workers=5) as ex:
            for res in ex.map(_gen_one, jobs):
                if not res:
                    continue
                key, variant = res["init"], res["variant"]
                blobs.append((key, res["data"]))
                (Path(config.PROSE_CACHE) / f"{config.SEED}_{key}_v{variant}.json").write_text(
                    json.dumps(res["data"]))
                print(f"  [prose] cached {key} v{variant}", flush=True)

    # flatten into per-surface pools text.py understands, de-duping identical items
    pool: dict = {"work_item": [], "pull_request": [], "support": [], "chat": [], "doc": []}
    smap = {"work_items": "work_item", "pull_requests": "pull_request", "support": "support",
            "chats": "chat", "docs": "doc"}
    seen = {s: set() for s in pool}
    for key, data in blobs:
        if not isinstance(data, dict):
            continue
        for skey, surface in smap.items():
            for it in (data.get(skey) or []):
                if not isinstance(it, dict):
                    continue
                title = str(it.get("title", "")).strip()
                body = str(it.get("body", "")).strip()
                if not body and not title:
                    continue
                sig = (title + " " + body).lower()
                if sig in seen[surface]:
                    continue
                seen[surface].add(sig)
                pool[surface].append({"init": key, "title": title or body[:80], "body": body or title})
    return pool


def install(force: bool = False) -> dict:
    """Build the pool and inject it into the shared PROSE provider. Returns counts per surface."""
    if not config.PROSE_ENABLED:
        print("[prose] SIM_PROSE=0 — deterministic prose only", flush=True)
        return {}
    pool = build_pool(force=force)
    PROSE.set_llm_pool(pool)
    return {k: len(v) for k, v in pool.items()}


if __name__ == "__main__":
    import sys
    counts = install(force="--force" in sys.argv)
    print("[prose] pool sizes:", json.dumps(counts))
