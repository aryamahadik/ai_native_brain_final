"""Batch-drain helper — process ALL pending work, in bounded chunks.

THE BUG THIS FIXES
------------------
Every write-path stage used to run exactly one query of the shape

    SELECT ... FROM <table> WHERE <watermark> ORDER BY ... LIMIT {SAMPLE_CAP}

with `SAMPLE_CAP = 20000`. `config.py` documents that constant as "max rows pulled per
(integration, stream) for inference" — and only `stage0_drift` uses it that way. Everywhere
else it was a bare whole-corpus LIMIT, and `run_all` invokes each stage exactly once. So at
100k rows a stage processed 20,000 (20%) and reported success; at 500k it processed 4%.
Nothing errored. Nothing warned. The graph was simply built from a fraction of the data.

THE FIX
-------
Turn the cap into a BATCH SIZE and loop until the watermark is drained. Every stage in this
pipeline is already watermark-driven (`pipeline_status`, `embedding IS NULL`, `route IS NULL`,
`status='relation_extracted'`, ...), so the loop terminates naturally and re-entry is safe —
that is the same property that makes `--reset` and crash-resume work.

Two guards make this safe rather than merely shorter:

  * NO-PROGRESS DETECTION. If a batch returns rows but the watermark does not advance, the
    loop would spin forever. `drain()` detects it, stops, and records `stalled: True` plus the
    offending count in the stats. A silent infinite loop is strictly worse than the truncation
    it replaces, so this is not optional.

  * EXPLICIT REMAINING COUNT. The returned stats always carry `remaining`, so a caller (and
    the run log) can assert the stage actually finished. `remaining > 0` means the stage did
    NOT complete — which is exactly the condition that used to be invisible.

Knob: BRAIN_BATCH_ROWS (config.BATCH_ROWS).
"""
from . import config, stopflag


def merge_stats(acc, new):
    """Sum numeric counters across batches; last-writer-wins for everything else.

    Booleans are deliberately excluded from summation (`dry_run: True` must stay True, not
    become 2) — bool is a subclass of int in Python, so this ordering matters.
    """
    if not acc:
        return dict(new or {})
    out = dict(acc)
    for k, v in (new or {}).items():
        prev = out.get(k)
        if isinstance(v, bool) or isinstance(prev, bool):
            out[k] = v
        elif isinstance(v, (int, float)) and isinstance(prev, (int, float)):
            out[k] = prev + v
        else:
            out[k] = v
    return out


def drain(fetch, process, *, remaining=None, batch_rows=None, label="stage",
          max_batches=None, verbose=True):
    """Run `process` over `fetch`ed batches until the work queue is empty.

    fetch(batch_rows, first_batch) -> list of rows for this batch
    process(rows, first_batch)     -> stats dict for this batch
    remaining()                    -> int, rows still pending (optional but strongly advised)

    Returns merged stats plus `batches`, `remaining` and (only if it happened) `stalled`.
    """
    batch = int(batch_rows or config.BATCH_ROWS)
    cap = int(max_batches or config.BATCH_MAX_BATCHES)
    stats, n_batches, first = {}, 0, True
    prev_remaining = None

    while True:
        # STOP between batches. Before this, "Stop" could not interrupt a running stage at all —
        # it was only honored at STAGE boundaries, and §2.T alone runs ~46 min on the production
        # VPS. A batch boundary is the right checkpoint: the batch that just committed is durable,
        # and everything left simply stays pending for the next run (watermark-driven, idempotent).
        if stopflag.check():
            stats["stopped"] = True
            if verbose:
                print(f"[drain] {label}: STOP requested — halting after {n_batches} batch(es); "
                      f"remaining work stays pending.", flush=True)
            break
        rows = fetch(batch, first)
        if not rows:
            break
        stats = merge_stats(stats, process(rows, first) or {})
        n_batches += 1
        first = False

        # A short batch means the watermark query had nothing more to give.
        if len(rows) < batch:
            break

        if remaining is not None:
            try:
                left = int(remaining())
            except Exception:
                left = None
            if left is not None:
                if left <= 0:
                    break
                # rows came back but nothing moved -> we would loop forever.
                if prev_remaining is not None and left >= prev_remaining:
                    stats["stalled"] = True
                    stats["stalled_at_remaining"] = left
                    if verbose:
                        print(f"[drain] {label}: STALLED — {left} rows still pending but the "
                              f"watermark did not advance after batch {n_batches}; stopping. "
                              f"This stage did NOT complete.", flush=True)
                    break
                prev_remaining = left

        if n_batches >= cap:
            stats["batch_cap_hit"] = True
            if verbose:
                print(f"[drain] {label}: hit BRAIN_BATCH_MAX_BATCHES={cap} after "
                      f"{n_batches} batches; stopping.", flush=True)
            break

    stats["batches"] = n_batches
    if remaining is not None:
        try:
            stats["remaining"] = int(remaining())
        except Exception:
            stats["remaining"] = None
    if verbose and stats.get("remaining"):
        print(f"[drain] {label}: WARNING — {stats['remaining']} rows still pending after "
              f"{n_batches} batch(es).", flush=True)
    return stats
