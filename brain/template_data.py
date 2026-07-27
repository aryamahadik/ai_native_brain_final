"""Demo TEMPLATE — export a fully-built KG once, import it into any (blank) workspace KG
with the whole 17-stage write path ALREADY run. No AI Brain re-run, no models loaded.

Why this works in one copy (see CLAUDE.md §0az): kg_edges carry LOGICAL endpoints
(`from_node_id` / `to_node_id`, 100% populated) and kg_nodes carry `node_id`, so a clone
never depends on ArcadeDB's internal RIDs — edges are rebuilt by matching the logical key.
Embeddings are stored INLINE in each kg_nodes record, so a plain CONTENT copy carries them
and the read path's cosine / PPR work the instant the import finishes.

What ships (the read / Data / Graph / Investigation paths read exactly these):
  kg_nodes (VERTEX, embeddings KEPT)  · kg_edges (EDGE, rebuilt by node_id)
  kg_node_facts · entity_resolution_map · integration_raw
  signal_clean  (embeddings STRIPPED — graph.py:233 never loads signal embeddings at query time)
Deliberately OMITTED: candidate_triples / signal_dedup_index / review_queue / run-state — those
are write-path STAGING; a static read-only demo does not need them (and they'd bloat the asset).

CLI:
  export (dev, once):  python3 -m brain.template_data export --db atmos_kg --out templates/whoop_demo
  import (manual):     python3 -m brain.template_data import --dir templates/whoop_demo --kg ws_<slug>_kg
  inspect:             python3 -m brain.template_data info  --dir templates/whoop_demo

Both batch mechanisms are ArcadeDB-verified to preserve ';' / newlines / unicode inside record
text (docs+vertices via `INSERT ... CONTENT [array]`; edges via param-renamed `CREATE EDGE`
sqlscript, reusing brain.arcade.BatchWriter._render).
"""
import argparse
import gzip
import json
import os
import re
import time
from datetime import datetime, timezone

from . import arcade

# (table, kind, fields-to-strip). Order matters for import: docs+vertices first, edges last.
TABLES = [
    ("integration_raw",       "document", ()),
    ("signal_clean",          "document", ("embedding",)),   # read path never loads signal embeddings
    ("kg_node_facts",         "document", ()),
    ("entity_resolution_map", "document", ()),
    ("kg_nodes",              "vertex",   ()),                # KEEP embeddings — the read path needs them
    ("kg_edges",              "edge",     ()),                # rebuilt from from_node_id / to_node_id
]

DOC_BATCH = 500       # records per CONTENT[array] insert
EDGE_BATCH = 200      # CREATE EDGE statements per sqlscript flush (matches KG_WRITE_BATCH)
FETCH_PAGE = 2000     # export pulls this many rows per HTTP call — bounded time+memory (scales to 100k+)
SCHEMA_VERSION = 1
# Embeddings dominate the git-shipped asset. MEASURED on the real KG: rounding the stored JSON
# float string to 4 dp shrinks kg_nodes 53->34 MB while cosine(orig, rounded) == 1.000000 (drift
# below float32 resolution — the read path can't tell). Still a JSON string, so vecio.decode reads
# it unchanged. 0 disables (full precision).
EMBED_EXPORT_DP = int(os.environ.get("TEMPLATE_EMBED_DP", "4"))

_INTERNAL_PREFIX = "@"          # ArcadeDB internal fields (@rid/@cat/@in/@out/@type) — never copied
_SAFE_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class TemplateError(RuntimeError):
    pass


class TemplateExists(TemplateError):
    """Raised when the target KG is already populated (refuse-to-clobber)."""


def _clean(rec, strip=()):
    """Drop ArcadeDB internals + any explicitly-stripped fields; keep all user data."""
    drop = set(strip)
    return {k: v for k, v in rec.items() if not k.startswith(_INTERNAL_PREFIX) and k not in drop}


def _shrink_embedding(rec):
    """Round the `embedding` JSON float string to EMBED_EXPORT_DP dp (lossless for cosine; big
    on-disk win). Left untouched if disabled, absent, base64, or unparseable — never lossy-fails."""
    if EMBED_EXPORT_DP <= 0:
        return rec
    e = rec.get("embedding")
    try:
        if isinstance(e, str) and e.lstrip().startswith("["):
            vec = json.loads(e)
        elif isinstance(e, list):
            vec = e
        else:
            return rec                      # base64 / None / other — leave as-is
        rec["embedding"] = json.dumps([round(float(x), EMBED_EXPORT_DP) for x in vec])
    except Exception:
        pass
    return rec


def _chunk(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


# ─────────────────────────────── EXPORT ───────────────────────────────
def export_template(src_db, out_dir, name="whoop_demo", label=None, description=None):
    """Snapshot the built KG in `src_db` to a portable, git-shippable bundle under `out_dir`."""
    os.makedirs(out_dir, exist_ok=True)
    manifest = {
        "name": name,
        "label": label or "WHOOP sample dataset",
        "description": description or "A fully-built knowledge graph so you can try AI investigation instantly.",
        "source_db": src_db,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "schema_version": SCHEMA_VERSION,
        "tables": [],
    }
    t0 = time.time()
    print(f"Exporting template '{name}' from {src_db} -> {out_dir}")
    for table, kind, strip in TABLES:
        # PAGINATED fetch (SKIP/LIMIT): one giant SELECT of an embedding-heavy table blows the read
        # timeout and RAM. Each page is <= FETCH_PAGE rows (well under the 20k HTTP cap, §0az), streamed
        # straight to the gz file so memory stays flat regardless of table size (scales to 100k+).
        path = os.path.join(out_dir, f"{table}.ndjson.gz")
        n = 0
        with gzip.open(path, "wt", encoding="utf-8") as fh:
            skip = 0
            while True:
                page = arcade.query_on(src_db, f"SELECT FROM `{table}` SKIP {skip} LIMIT {FETCH_PAGE}")
                if not page:
                    break
                for r in page:
                    rec = _clean(r, strip)
                    if kind == "vertex" and "embedding" in rec:
                        rec = _shrink_embedding(rec)
                    fh.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")
                    n += 1
                if len(page) < FETCH_PAGE:
                    break
                skip += FETCH_PAGE
        mb = os.path.getsize(path) / 1e6
        manifest["tables"].append({"name": table, "kind": kind, "count": n, "file": f"{table}.ndjson.gz",
                                   "size_mb": round(mb, 2)})
        print(f"  + {table:<22} {n:>7} rows  ->  {mb:6.2f} MB gz")
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
    total_mb = sum(t["size_mb"] for t in manifest["tables"])
    print(f"done: {sum(t['count'] for t in manifest['tables'])} rows, {total_mb:.1f} MB total, "
          f"{time.time() - t0:.1f}s  ->  {out_dir}/manifest.json")
    return manifest


# ─────────────────────────────── IMPORT ───────────────────────────────
def read_manifest(bundle_dir):
    with open(os.path.join(bundle_dir, "manifest.json"), encoding="utf-8") as fh:
        return json.load(fh)


def _read_ndjson(path):
    out = []
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def _idx_props(r):
    """schema:indexes 'properties' comes as [['col']] or ['col'] or None — flatten to a set."""
    props = r.get("properties") or []
    out = set()
    for p in props:
        if isinstance(p, (list, tuple)):
            out.update(str(x) for x in p)
        elif p is not None:
            out.add(str(p))
    return out


def _ensure_schema(kg_db):
    """Belt-and-suspenders: the workspace's schema clone already provisions every type + index
    (from the global atmos_kg), but a template could predate a type, so create what we insert
    into and make sure the traversal columns are indexed. We deliberately do NOT touch
    signal_clean's single-column indexes — production atmos_kg carries them and counts correctly;
    §0h forbids only a COMPOSITE (integration,stream) index (the IN+LIKE-count hazard), so we drop
    ONLY that exact shape if it ever appears."""
    ddl = {"document": "DOCUMENT", "vertex": "VERTEX", "edge": "EDGE"}
    for table, kind, _ in TABLES:
        try:
            arcade.command_on(kg_db, f"CREATE {ddl[kind]} TYPE `{table}` IF NOT EXISTS")
        except Exception:
            pass
    try:
        idx = arcade.query_on(kg_db, "SELECT name, typeName, properties FROM schema:indexes") or []
    except Exception as e:
        print(f"[template] index introspection skipped: {e}")
        idx = []
    edge_cols = {c for r in idx if r.get("typeName") == "kg_edges" for c in _idx_props(r)}
    for col in ("from_node_id", "to_node_id"):
        try:
            arcade.command_on(kg_db, f"CREATE PROPERTY kg_edges.{col} IF NOT EXISTS STRING")
            if col not in edge_cols:
                arcade.command_on(kg_db, f"CREATE INDEX IF NOT EXISTS ON kg_edges ({col}) NOTUNIQUE")
        except Exception:
            pass
    # kg_nodes.node_id MUST be indexed — the edge rebuild does 60k+ WHERE node_id=:f lookups.
    if not any(r.get("typeName") == "kg_nodes" and "node_id" in _idx_props(r) for r in idx):
        try:
            arcade.command_on(kg_db, "CREATE INDEX IF NOT EXISTS ON kg_nodes (node_id) NOTUNIQUE")
        except Exception:
            pass
    # §0h: kill ONLY a composite (integration,stream) signal_clean index — never the legitimate
    # single-column ones (signal_id/raw_id/… exist in production and are safe).
    for r in idx:
        if r.get("typeName") == "signal_clean" and {"integration", "stream"} <= _idx_props(r) and r.get("name"):
            try:
                arcade.command_on(kg_db, f"DROP INDEX `{r['name']}`")
                print(f"[template] dropped forbidden composite signal_clean index {r['name']} (§0h)")
            except Exception:
                pass


def _import_edges(kg_db, edges, node_ids, on_flush=None):
    """Rebuild every edge by its LOGICAL endpoints, batched + param-safe (reuses the exact
    write-path CREATE EDGE shape from stage3_kg). Endpoints missing from the node set are skipped
    (a dangling edge can't be created) and counted. `on_flush(made_in_batch)` is best-effort."""
    buf, skipped, made = [], 0, 0

    def flush():
        nonlocal made
        if not buf:
            return
        sqlscript, merged = arcade.BatchWriter._render(buf)
        arcade.script_on(kg_db, sqlscript, merged or None)   # sqlscript = multi-statement (command_on is single-SQL)
        made += len(buf)
        if on_flush:
            on_flush(len(buf))
        buf.clear()

    for e in edges:
        f, t = e.get("from_node_id"), e.get("to_node_id")
        if not f or not t or f not in node_ids or t not in node_ids:
            skipped += 1
            continue
        props = {k: v for k, v in e.items() if not k.startswith(_INTERNAL_PREFIX) and _SAFE_KEY.match(k)}
        props["from_node_id"], props["to_node_id"] = f, t
        set_clause = ", ".join(f"{k}=:{k}" for k in props)
        sql = ("CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:__f) "
               f"TO (SELECT FROM kg_nodes WHERE node_id=:__t) SET {set_clause}")
        params = dict(props); params["__f"] = f; params["__t"] = t
        buf.append((sql, params))
        if len(buf) >= EDGE_BATCH:
            flush()
    flush()
    return made, skipped


def _wipe_bundle_tables(kg_db, manifest):
    """TRUNCATE exactly the tables this bundle is about to write. Raises if any will not clear.

    TRUNCATE rather than a chunked DELETE loop: on a large table each `DELETE ... LIMIT` is a long
    transaction whose HTTP call times out, which is precisely how a "wipe" silently left rows behind
    and produced the duplicate-key failure this replaces. MEASURED: TRUNCATE clears 2,000 rows in
    0.05s where the DELETE loop hangs. DELETE stays as the fallback for a type TRUNCATE refuses.

    Scoped to the tables the BUNDLE owns — chat, connections, initiatives, pages, calendar and
    settings are untouched, because loading a demo dataset must not wipe someone's real work.
    """
    names = [t["name"] for t in manifest.get("tables", []) if t.get("name")]
    if "kg_edges" not in names:
        names.append("kg_edges")           # written by _import_edges even if listed as the edge table
    left = []
    for name in names:
        try:
            cnt = arcade.query_on(kg_db, f"SELECT count(*) as c FROM `{name}`") or [{}]
            if not int((cnt[0] or {}).get("c") or 0):
                continue
        except Exception:                                             # noqa: BLE001
            continue                       # type absent in this workspace — nothing to clear
        try:
            arcade.command_on(kg_db, f"TRUNCATE TYPE `{name}`")
        except Exception:                                             # noqa: BLE001
            verb = "DELETE VERTEX FROM" if name == "kg_nodes" else "DELETE FROM"
            for _ in range(500):
                try:
                    c2 = arcade.query_on(kg_db, f"SELECT count(*) as c FROM `{name}`") or [{}]
                    if not int((c2[0] or {}).get("c") or 0):
                        break
                    arcade.command_on(kg_db, f"{verb} `{name}` LIMIT 5000")
                except Exception:                                     # noqa: BLE001
                    break
        try:
            c3 = arcade.query_on(kg_db, f"SELECT count(*) as c FROM `{name}`") or [{}]
            if int((c3[0] or {}).get("c") or 0):
                left.append(name)
        except Exception:                                             # noqa: BLE001
            pass
    if left:
        # Loading on top of rows we failed to clear IS the bug being fixed — refuse instead.
        raise TemplateExists(
            f"Could not clear {', '.join(left)} in {kg_db}; refusing to import on top of it.")
    print(f"  cleared {len(names)} table(s) in {kg_db} before import")


def import_template(bundle_dir, kg_db, progress=None, force=False):
    """Materialize the bundle into `kg_db` (an EXISTING, schema-provisioned workspace KG).
    Refuses a populated target unless force=True. `progress(done, total, stage)` is best-effort."""
    manifest = read_manifest(bundle_dir)
    total = sum(t["count"] for t in manifest["tables"])
    done = [0]

    def emit(stage, add=0):
        done[0] += add
        if progress:
            try:
                progress(done[0], total, stage)
            except Exception:
                pass

    existing = arcade.query_on(kg_db, "SELECT count(*) as c FROM kg_nodes") or [{}]
    if not force and int(existing[0].get("c", 0) or 0) > 0:
        raise TemplateExists(f"{kg_db} already has {existing[0].get('c')} KG nodes — refusing to overwrite.")

    _ensure_schema(kg_db)
    # FORCE MEANS REPLACE, NOT APPEND.
    #
    # `force` used to skip only the WARNING and then INSERT on top of whatever was already there.
    # The bundle carries its own primary keys and `integration_raw.raw_id` is uniquely indexed, so
    # importing into a populated KG could NEVER succeed — it failed with "Found duplicate key ... on
    # index 'integration_raw[raw_id]'" the moment it reached a row the workspace already had. There
    # was no append that could work; the only sound meaning of "load the sample over existing data"
    # is to replace the tables the bundle owns first.
    if force:
        emit("clearing")
        _wipe_bundle_tables(kg_db, manifest)
    emit("preparing")

    t0 = time.time()
    node_ids = set()
    for t in manifest["tables"]:
        if t["kind"] == "edge":
            continue
        recs = _read_ndjson(os.path.join(bundle_dir, t["file"]))
        if t["name"] == "kg_nodes":
            node_ids = {r.get("node_id") for r in recs if r.get("node_id")}
        for batch in _chunk(recs, DOC_BATCH):
            arcade.command_on(kg_db, f"INSERT INTO `{t['name']}` CONTENT " + json.dumps(batch, default=str))
            emit(t["name"], add=len(batch))
        print(f"  + {t['name']:<22} {t['count']:>7} rows")

    et = next((t for t in manifest["tables"] if t["kind"] == "edge"), None)
    made = skipped = 0
    if et:
        edges = _read_ndjson(os.path.join(bundle_dir, et["file"]))
        made, skipped = _import_edges(kg_db, edges, node_ids,
                                      on_flush=lambda n: emit("kg_edges", add=n))
        done[0] = total  # dangling-skipped edges never advance the counter; pin it to 100%
        emit("kg_edges")
        print(f"  + kg_edges              {made:>7} rebuilt" + (f"  ({skipped} dangling skipped)" if skipped else ""))

    dt = time.time() - t0
    result = {"kg_db": kg_db, "nodes": len(node_ids), "edges": made, "edges_skipped": skipped,
              "rows": total, "seconds": round(dt, 1)}
    print(f"done: {len(node_ids)} nodes, {made} edges, {total} rows in {dt:.1f}s -> {kg_db}")
    return result


# ─────────────────────────────── CLI ───────────────────────────────
def _default_templates_dir():
    return os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "templates")


def main():
    ap = argparse.ArgumentParser(description="Demo KG template: export once, import anywhere (no brain re-run).")
    sub = ap.add_subparsers(dest="cmd", required=True)

    pe = sub.add_parser("export", help="snapshot a built KG DB to a portable bundle")
    pe.add_argument("--db", default="atmos_kg", help="source KG database (the built one)")
    pe.add_argument("--out", default=None, help="output dir (default: <repo>/templates/whoop_demo)")
    pe.add_argument("--name", default="whoop_demo")
    pe.add_argument("--label", default=None)
    pe.add_argument("--description", default=None)

    pi = sub.add_parser("import", help="materialize a bundle into a workspace KG")
    pi.add_argument("--dir", required=True, help="bundle dir (contains manifest.json)")
    pi.add_argument("--kg", required=True, help="target workspace KG database, e.g. ws_<slug>_kg")
    pi.add_argument("--force", action="store_true", help="import even if the target already has data")

    pf = sub.add_parser("info", help="print a bundle's manifest")
    pf.add_argument("--dir", required=True)

    args = ap.parse_args()
    if args.cmd == "export":
        out = args.out or os.path.join(_default_templates_dir(), args.name)
        export_template(args.db, out, name=args.name, label=args.label, description=args.description)
    elif args.cmd == "import":
        import_template(args.dir, args.kg,
                        progress=lambda d, t, s: print(f"  … {d}/{t} ({s})", end="\r"),
                        force=args.force)
    elif args.cmd == "info":
        m = read_manifest(args.dir)
        print(json.dumps(m, indent=2))


if __name__ == "__main__":
    main()
