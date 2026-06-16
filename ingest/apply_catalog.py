"""Write the canonical catalog (ingest/catalog.py) into integration_streams — the DB stream
catalog the UI reads. Sets the REAL endpoint_path, primary_key, cursor_field, sync mode, and the
field list (default_field_map.fields) for every stream of all 18 integrations. Idempotent UPSERT.

    python3 -m ingest.apply_catalog
"""
import json
import uuid

from . import db, catalog


def apply():
    report = {}
    for slug, c in catalog.CATALOG.items():
        existing = {r["stream"] for r in
                    db.q("SELECT stream FROM integration_streams WHERE integration_slug = :s", {"s": slug})}
        added = updated = 0
        order = 0
        for stream, spec in c.get("streams", {}).items():
            order += 1
            endpoint = (spec.get("endpoint") or "").lstrip("/")
            fm = {"fields": spec.get("fields", []), "list_key": spec.get("list_key"),
                  "method": spec.get("method", "GET"), "requires": spec.get("requires"),
                  "pagination": spec.get("pagination")}
            pk = spec.get("pk")
            cur = spec.get("cursor")
            mode = "incremental" if cur else "full_refresh"
            disp = stream.replace("_", " ").title()
            if stream in existing:
                db.cmd("UPDATE integration_streams SET endpoint_path = :e, primary_key = :pk, "
                       "cursor_field = :cf, default_sync_mode = :m, default_field_map = :fm, "
                       "sort_order = :o WHERE integration_slug = :s AND stream = :st",
                       {"e": endpoint, "pk": pk, "cf": cur, "m": mode, "fm": json.dumps(fm),
                        "o": order, "s": slug, "st": stream})
                updated += 1
            else:
                db.cmd("INSERT INTO integration_streams CONTENT " + json.dumps({
                    "id": str(uuid.uuid4()), "integration_slug": slug, "stream": stream,
                    "display_name": disp, "endpoint_path": endpoint, "primary_key": pk,
                    "cursor_field": cur, "default_selected": True, "default_sync_mode": mode,
                    "default_field_map": fm, "sort_order": order}, default=str))
                added += 1
        report[slug] = {"streams": len(c.get("streams", {})), "added": added, "updated": updated}
    return report


if __name__ == "__main__":
    rep = apply()
    tot = sum(v["streams"] for v in rep.values())
    print(f"applied catalog → integration_streams ({tot} streams across {len(rep)} integrations)")
    for slug, v in rep.items():
        print(f"  {slug:12} {v['streams']} streams (+{v['added']} new, {v['updated']} updated)")
