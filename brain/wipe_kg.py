"""Wipe the DERIVED brain/KG tables so the pipeline can re-run from scratch, while PRESERVING
integration_raw payloads, integration connections, and chats. Targets BRAIN_DB (default atmos_kg).

DRY-RUN by default — prints exactly what it WOULD clear vs keep. Pass --yes to actually wipe.

  KEEP (never touched): integration_raw payloads · integrations · connections · connection_streams
    · integration_streams · sync_runs · sync_run_streams · schema_fingerprints · chat_* · query_log
  WIPE (regeneratable, rebuilt by Run AI Brain): signal_dedup_index · signal_clean ·
    candidate_triples · entity_resolution_map · kg_nodes · kg_edges · kg_node_facts ·
    kg_node_summaries · kg_quarantine · review_queue · pipeline_alerts · clusters ·
    signal_candidate · evidence_links · hawkes_priors · hypotheses
  RESET: integration_raw pipeline markers (so every payload reprocesses) + brain_status

Safety: the WIPE set is an explicit allowlist; any type that is neither in KEEP nor WIPE is
reported as UNKNOWN and left untouched (so a new table can never be silently deleted), and a
keep/wipe overlap aborts the run.

  Usage:  BRAIN_DB=atmos_kg python3 -m brain.wipe_kg          # dry-run (shows the plan)
          BRAIN_DB=atmos_kg python3 -m brain.wipe_kg --yes    # actually wipe
"""
import argparse

from . import arcade, config

# preserved — raw payloads, integration connections, chats. NEVER deleted.
KEEP = {
    "integration_raw", "integrations", "connections", "connection_streams",
    "integration_streams", "sync_runs", "sync_run_streams", "schema_fingerprints",
    "chat_conversations", "chat_messages", "chat_context_items", "chat_thread_summaries",
    "query_log",
}

# (type, kind) — kind decides the delete form (vertex/edge/doc). Order matters: edges before
# their vertices. Only these named types are ever cleared.
WIPE = [
    ("kg_edges", "edge"),
    ("kg_nodes", "vertex"),
    ("kg_node_facts", "doc"),
    ("kg_node_summaries", "doc"),
    ("kg_quarantine", "doc"),
    ("candidate_triples", "doc"),
    ("entity_resolution_map", "doc"),
    ("review_queue", "doc"),
    ("signal_clean", "doc"),
    ("signal_dedup_index", "doc"),
    ("pipeline_alerts", "doc"),
    ("clusters", "doc"),
    ("signal_candidate", "doc"),
    ("evidence_links", "doc"),
    ("hawkes_priors", "doc"),
    ("hypotheses", "doc"),
]
SCRATCH = ("_t_v", "_t_e", "_perf_test", "_bw_test", "_v_node", "_e_edge")  # stray test types → drop
RESET_MARKER = "brain_status"   # cleared so a stale 'running' flag can't block the next run


def _count(t):
    try:
        return arcade.count(f"SELECT count(*) as c FROM `{t}`")
    except arcade.ArcadeError:
        return None   # type doesn't exist in this db


def _all_types():
    try:
        return {r.get("name") for r in arcade.query("SELECT name FROM schema:types") if r.get("name")}
    except arcade.ArcadeError:
        return set()


def run(yes=False):
    db = config.ARCADE_DB
    wipe_names = {t for t, _ in WIPE}
    overlap = KEEP & wipe_names
    if overlap:
        raise SystemExit(f"REFUSING: keep/wipe overlap {overlap}")

    present = _all_types()
    unknown = present - KEEP - wipe_names - set(SCRATCH) - {RESET_MARKER}

    print(f"target database: {db}    (mode: {'WIPE' if yes else 'dry-run'})")
    print("\nKEEP — preserved (raw payloads · connections · chats):")
    for t in sorted(KEEP):
        c = _count(t)
        if c is not None:
            print(f"  {t:24s} {c:>7}")

    print("\nWIPE — derived, regeneratable by Run AI Brain:")
    plan = [(t, kind, _count(t)) for t, kind in WIPE]
    plan = [(t, kind, c) for t, kind, c in plan if c is not None]
    for t, _kind, c in plan:
        print(f"  {t:24s} {c:>7}   {'-> clearing' if yes else '(would clear)'}")

    drop = [t for t in SCRATCH if t in present]
    if drop:
        print("\nDROP — stray test types:", ", ".join(drop))
    if unknown:
        print("\nUNKNOWN (left untouched — not in keep or wipe list):", ", ".join(sorted(unknown)))

    if not yes:
        print("\n[dry-run] Nothing was deleted. Re-run with --yes to wipe.")
        return {"db": db, "dry_run": True, "would_wipe": [t for t, _, _ in plan], "unknown": sorted(unknown)}

    for t, kind, _c in plan:
        if kind == "vertex":
            arcade.command(f"DELETE VERTEX FROM `{t}`")
        else:
            arcade.command(f"DELETE FROM `{t}`")
    for t in drop:
        try:
            arcade.command(f"DROP TYPE `{t}` UNSAFE")
        except arcade.ArcadeError:
            pass
    # reset every raw row so the brain reprocesses it, and clear the run marker
    arcade.command("UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, "
                   "dedup_stage, supersedes_raw_id")
    try:
        arcade.command(f"DELETE FROM `{RESET_MARKER}`")
    except arcade.ArcadeError:
        pass

    raw = _count("integration_raw")
    print(f"\nWIPED {len(plan)} derived tables in {db}. Preserved: integration_raw "
          f"({raw} payloads), connections, chats. Now run 'Run AI Brain' (or "
          f"`BRAIN_DB={db} python3 -m brain.run_all`) to rebuild.")
    return {"db": db, "wiped": [t for t, _, _ in plan], "raw_preserved": raw}


def main():
    ap = argparse.ArgumentParser(description="Wipe derived brain/KG tables (keep raw/connections/chats)")
    ap.add_argument("--yes", action="store_true", help="actually delete (default is a dry-run preview)")
    args = ap.parse_args()
    run(yes=args.yes)


if __name__ == "__main__":
    main()
