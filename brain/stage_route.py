"""Signal Routing Gateway · 4 layers  (canvas node: n-stage4a) — end of §1.

Assigns every signal_clean survivor a route ∈ {S, H, T} that decides which §2
lane processes it:
  S = Structured  → Lane S (RML mapping: charges, events, metrics, users, files)
  T = Text        → Lane T (entity extraction: messages, comments)
  H = Hybrid      → both (issues, tickets, PRs, pages — structured fields + body)

The cost wedge: Lane S is ~free, so routing the ~65% structured bulk to S keeps
the expensive text extraction off most signals.

Four layers, highest-confidence first:
  L4 Memory     — content_hash → cached route in signal_dedup_index (re-syncs, conf 1.0)
  L1 Policy     — curated (integration:stream) → route table (grounded in real
                  stream profiling; covers all current streams deterministically)
  L2 Keys       — structured-field-name fingerprints (S_KEYS / T_KEYS)   } fallback
  L3 Naturalness— text-words + text/payload byte ratio                   } for unknown streams

  READS : signal_clean (route IS NULL), signal_dedup_index (L4 cache)
  WRITES: signal_clean.route / route_confidence / route_reason ;
          signal_dedup_index.route (populates the L4 cache for future re-syncs)

Idempotent (only routes rows with null route); --reset clears.
"""
import argparse
import json
from collections import Counter

from . import arcade, config, normalize, drain

# ── L1 policy: (integration:stream) → route. Grounded in per-stream text/structure
# profiling of the real data (not guessed). S = no narrative text; T = pure
# message/comment text; H = entity carrying both structured fields and a body. ──
_S = [  # structured / no narrative text
    "amplitude:event_segmentation", "amplitude:events", "amplitude:users",
    "confluence:spaces", "confluence:users", "datadog:monitors", "datadog:slos",
    "figma:files", "figma:projects", "gdrive:changes", "gdrive:permissions",
    "gdrive:revisions", "github:events", "gitlab:jobs", "gitlab:pipelines",
    "intercom:companies", "intercom:contacts", "intercom:tickets", "linear:cycles",
    "linear:users", "mixpanel:events", "mixpanel:profiles", "notion:blocks",
    "notion:comments", "notion:users", "posthog:events", "posthog:feature_flags",
    "posthog:insights", "posthog:persons", "sentry:projects", "sentry:releases",
    "sentry:teams", "slack:channels", "slack:users", "stripe:charges",
    "stripe:customers", "stripe:events", "stripe:invoices", "stripe:subscriptions",
    "teams:channels", "teams:users", "zendesk:organizations", "zendesk:ticket_metrics",
    "zendesk:users",
]
_T = [  # pure text: messages + comments
    "slack:messages", "teams:channel_messages", "teams:chat_messages",
    "confluence:comments", "figma:comments", "gdrive:comments", "github:comments",
    "linear:comments",
]
_H = [  # hybrid: structured fields + narrative body
    "confluence:blog_posts", "confluence:pages", "datadog:events", "datadog:incidents",
    "datadog:logs", "figma:components", "figma:file_versions", "gdrive:files",
    "github:commits", "github:issues", "github:pull_requests", "gitlab:commits",
    "gitlab:issues", "gitlab:merge_requests", "intercom:conversations", "jira:issues",
    "linear:issues", "linear:projects", "notion:databases", "notion:pages",
    "sentry:events", "sentry:issues", "zendesk:tickets",
]
POLICY = {**{k: "S" for k in _S}, **{k: "T" for k in _T}, **{k: "H" for k in _H}}

# ── L2 key fingerprints — structured business fields vs message-envelope text ──
S_KEYS = frozenset({
    "amount", "status", "currency", "count", "price", "quantity", "total", "paid",
    "refunded", "captured", "state", "priority", "severity", "level", "duration",
    "rate", "score", "version", "code", "sku", "tier", "plan", "platform", "country",
    "metric", "value", "event_type",
})
T_KEYS = frozenset({"text", "message", "body", "comment", "content", "note"})

TEXT_MIN_WORDS = 4
TEXT_RATIO = 0.45   # text bytes / payload bytes ≥ this -> text-dominant



def _payload_obj(structured_fields):
    if isinstance(structured_fields, str):
        try:
            return json.loads(structured_fields)
        except Exception:
            return {}
    return structured_fields if isinstance(structured_fields, dict) else {}


def classify(integration, stream, normalized_text, structured_fields):
    """Return (route, confidence, reason). L1 policy first, then L2/L3 fallback."""
    # Scraped records are narrative evidence plus a small, meaningful provenance
    # header (URL-proven subject/rating/date). H runs the content through Lane T and
    # lets Lane S add only that grounded header; a plain T route used to skip the
    # subject receipt entirely and force NER to infer identity from a page title.
    if integration == "web_scrape":
        return "H", 0.99, "L1 web-scrape content + provenance"
    key = f"{integration}:{stream}"
    if key in POLICY:
        return POLICY[key], 0.95, f"L1 policy {key}"

    # L2/L3 fallback for streams not in the policy table
    text = normalized_text or ""
    words = len(normalize.tokens(text))
    payload = _payload_obj(structured_fields)
    keys = {k.lower() for k in payload} if isinstance(payload, dict) else set()
    s_hits = len(keys & S_KEYS)
    t_hits = len(keys & T_KEYS)
    payload_bytes = len(json.dumps(payload, separators=(",", ":"), default=str)) if payload else 0
    ratio = len(text) / payload_bytes if payload_bytes else 0.0

    if words < TEXT_MIN_WORDS:
        return "S", 0.7, f"L3 structured (no text, {words}w; S_keys={s_hits})"
    if ratio >= TEXT_RATIO or (t_hits and s_hits == 0):
        return "T", 0.7, f"L3 text-dominant (ratio {ratio:.2f}, {words}w)"
    return "H", 0.65, f"L3 hybrid (text+structure, ratio {ratio:.2f}, S_keys={s_hits})"


def reset():
    arcade.command("UPDATE signal_clean REMOVE route, route_confidence, route_reason")
    arcade.command("UPDATE signal_dedup_index REMOVE route, route_cached_at")


def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT signal_id, raw_id, integration, stream, normalized_text, structured_fields "
        "FROM signal_clean WHERE route IS NULL AND (integration <> 'web_scrape' "
        "OR scrape_scope_status = 'admitted') "
        f"LIMIT {cap}"
    )
    # L4 cache: content_hash route already decided for this content (re-sync fast path)
    cache = {}
    for r in arcade.query("SELECT first_seen_raw_id, route FROM signal_dedup_index WHERE route IS NOT NULL"):
        if r.get("first_seen_raw_id") and r.get("route"):
            cache[r["first_seen_raw_id"]] = r["route"]

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
             "routed": 0, "by_route": Counter(), "by_layer": Counter()}
    bw = None if dry_run else arcade.BatchWriter()

    for r in rows:
        rid = r.get("raw_id")
        if rid in cache:
            route, conf, reason, layer = cache[rid], 1.0, "L4 cache", "L4"
        else:
            route, conf, reason = classify(r.get("integration"), r.get("stream"),
                                           r.get("normalized_text"), r.get("structured_fields"))
            layer = "L1" if reason.startswith("L1") else "L2/L3"
        stats["routed"] += 1
        stats["by_route"][route] += 1
        stats["by_layer"][layer] += 1
        if not dry_run:
            bw.add(
                "UPDATE signal_clean SET route = :rt, route_confidence = :c, route_reason = :rs "
                "WHERE signal_id = :sid",
                {"rt": route, "c": conf, "rs": reason, "sid": r["signal_id"]},
            )
            if rid not in cache:  # populate L4 cache for future re-syncs of this content
                bw.add(
                    "UPDATE signal_dedup_index SET route = :rt WHERE first_seen_raw_id = :r",
                    {"rt": route, "r": rid},
                )

    if not dry_run:
        bw.flush()
    stats["by_route"] = dict(stats["by_route"])
    stats["by_layer"] = dict(stats["by_layer"])
    total = max(stats["routed"], 1)
    stats["distribution_pct"] = {k: round(100 * v / total, 1) for k, v in stats["by_route"].items()}
    return stats



# ── BATCH DRAIN (2026-07-25) ──────────────────────────────────────────────────────────────
# `run()` used to execute the body ONCE with `LIMIT SAMPLE_CAP` (20,000). run_all calls each
# stage exactly once, so above 20,000 pending rows the stage silently processed a PREFIX and
# reported success. The body below is unchanged and is now the per-BATCH unit; this wrapper
# repeats it until the watermark is drained, and reports `remaining` so an incomplete stage is
# visible instead of silent. See brain/drain.py.
def run(dry_run=False, do_reset=False, limit=None):
    if dry_run:
        # dry-run never advances the watermark, so draining would loop forever. One batch is
        # exactly what a dry run is for: inspect what the next batch would do.
        return _run_batch(dry_run=True, do_reset=do_reset, limit=limit)

    def _remaining():
        return arcade.count("SELECT count(*) as c FROM signal_clean WHERE route IS NULL AND (integration <> 'web_scrape' OR scrape_scope_status = 'admitted')")

    first = {"v": True}

    def _fetch(batch, is_first):
        # The body re-queries its own watermark, so the wrapper only needs to know whether any
        # work is left; the batch itself is fetched inside _run_batch.
        # do_reset MUST force the first pass: the reset happens inside _run_batch, so if we
        # short-circuited on an empty watermark here, `run(do_reset=True)` would silently skip
        # the reset entirely and leave stale output behind. (Caught by Gate B, which reported
        # batches=0 on the second run.)
        if is_first and do_reset:
            return [1]
        return [1] if _remaining() > 0 else []

    def _process(_rows, is_first):
        st = _run_batch(dry_run=False, do_reset=(do_reset and first["v"]), limit=limit)
        first["v"] = False
        return st

    return drain.drain(_fetch, _process, remaining=_remaining,
                       batch_rows=1, label='stage_route')

def main():
    ap = argparse.ArgumentParser(description="Signal Routing Gateway · 4-layer (S/H/T)")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="clear routes first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
