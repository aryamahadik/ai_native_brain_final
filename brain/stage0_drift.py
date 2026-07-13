"""Stage 0 · DRIFT  (canvas node: n-autoschema)

A side-channel watchdog over integration_raw. It NEVER mutates integration_raw.

  READS : integration_raw, schema_fingerprints
  WRITES: pipeline_alerts

Two checks, faithful to atmos_v1_FINAL_targeted.html:

  1. Schema drift — GenSON infers the current JSON schema per (integration, stream),
     then diffs it against the stored schema_fingerprints baseline. Added / removed
     fields and changed types become `schema_drift` alerts.

  2. Data-quality assertions — the Soda-Core upgrade, implemented in pure Python:
     missing_percent and invalid_percent over critical envelope fields. A breach
     of config.MISSING_PCT_MAX / INVALID_PCT_MAX becomes a `data_quality` alert.

Re-runs are idempotent: an alert with the same content (signature) is not written
twice while an identical one is still `open`.
"""
import argparse
import hashlib
import json
import uuid
from datetime import datetime, timezone

from . import arcade, config

ALERT_SCHEMA_DRIFT = "schema_drift"
ALERT_DATA_QUALITY = "data_quality"

# severity ranking so an aggregated alert can carry the worst finding's level
_SEV_RANK = {"low": 1, "medium": 2, "high": 3}
_KIND_SEVERITY = {
    "field_added": "low",
    "type_widened": "low",
    "field_removed": "high",
    "type_changed": "high",
}


def now_iso():
    return datetime.now(timezone.utc).isoformat()


# ── GenSON schema inference ──────────────────────────────────────────────────
def infer_schema(objects):
    """Infer a JSON Schema from a list of payloads using GenSON."""
    try:
        from genson import SchemaBuilder
    except ImportError as e:  # pragma: no cover - environment guard
        raise RuntimeError(
            "genson is required for Stage 0 drift — install with: "
            ".venv/bin/pip install genson"
        ) from e

    builder = SchemaBuilder()
    added = 0
    for obj in objects:
        if isinstance(obj, (dict, list)):
            builder.add_object(obj)
            added += 1
    if added == 0:
        return None
    return builder.to_schema()


# ── schema-tree helpers (anyOf / array aware) ────────────────────────────────
def _types(node):
    """Set of JSON types a schema node permits, flattening type-lists and anyOf."""
    if not isinstance(node, dict):
        return frozenset()
    out = set()
    t = node.get("type")
    if isinstance(t, str):
        out.add(t)
    elif isinstance(t, list):
        out.update(t)
    for sub in node.get("anyOf") or []:
        out |= _types(sub)
    return frozenset(out)


def _object_props(node):
    """Merged `properties` dict, looking through an anyOf that contains an object.

    GenSON emits `anyOf: [null, {type:object, properties:{...}}]` for fields that
    are sometimes null (e.g. Jira `priority`/`assignee`). Without this, the same
    data would diff as a mass field-removal."""
    if not isinstance(node, dict):
        return {}
    props = dict(node.get("properties") or {})
    for sub in node.get("anyOf") or []:
        if isinstance(sub, dict):
            for k, v in (sub.get("properties") or {}).items():
                props.setdefault(k, v)
    return props


def _items(node):
    """Array item schema, looking through anyOf."""
    if not isinstance(node, dict):
        return None
    if isinstance(node.get("items"), dict):
        return node["items"]
    for sub in node.get("anyOf") or []:
        if isinstance(sub, dict) and isinstance(sub.get("items"), dict):
            return sub["items"]
    return None


def _join(path, key):
    return f"{path}.{key}" if path else key


def diff_schema(old, new, path="", depth=0):
    """Return a list of drift findings comparing baseline `old` to current `new`."""
    findings = []
    if depth > config.SCHEMA_DIFF_MAX_DEPTH or not isinstance(old, dict) or not isinstance(new, dict):
        return findings

    old_t, new_t = _types(old), _types(new)
    if old_t and new_t and old_t != new_t:
        kind = "type_widened" if new_t > old_t else "type_changed"
        findings.append({
            "kind": kind,
            "path": path or "(root)",
            "from": sorted(old_t),
            "to": sorted(new_t),
        })

    old_props, new_props = _object_props(old), _object_props(new)
    for key in sorted(new_props.keys() - old_props.keys()):
        findings.append({"kind": "field_added", "path": _join(path, key)})
    for key in sorted(old_props.keys() - new_props.keys()):
        findings.append({"kind": "field_removed", "path": _join(path, key)})
    for key in sorted(old_props.keys() & new_props.keys()):
        findings.extend(diff_schema(old_props[key], new_props[key], _join(path, key), depth + 1))

    old_items, new_items = _items(old), _items(new)
    if isinstance(old_items, dict) and isinstance(new_items, dict):
        findings.extend(diff_schema(old_items, new_items, _join(path, "[]"), depth + 1))

    return findings


def _max_severity(findings, kind_key="kind"):
    worst = "low"
    for f in findings:
        sev = _KIND_SEVERITY.get(f.get(kind_key), "low") if kind_key == "kind" else f.get("severity", "low")
        if _SEV_RANK[sev] > _SEV_RANK[worst]:
            worst = sev
    return worst


# ── data-quality assertions ──────────────────────────────────────────────────
def _field_valid(field, value):
    """Whether a present value is acceptable for a critical field."""
    if value is None:
        return False
    if field == "payload":
        return isinstance(value, dict) and len(value) > 0
    # the rest are identifier/string fields
    return isinstance(value, str) and value.strip() != ""


def assess_quality(rows):
    """missing% / invalid% per critical field over `rows`; findings on breach."""
    findings = []
    total = len(rows)
    if total == 0:
        return findings
    for field in config.CRITICAL_FIELDS:
        missing = invalid = 0
        for r in rows:
            present = field in r and r[field] is not None
            if not present:
                missing += 1
            elif not _field_valid(field, r[field]):
                invalid += 1
        missing_pct = round(missing / total * 100, 3)
        invalid_pct = round(invalid / total * 100, 3)
        if missing_pct >= config.MISSING_PCT_MAX:
            findings.append({"field": field, "check": "missing_percent",
                             "pct": missing_pct, "threshold": config.MISSING_PCT_MAX, "severity": "high"})
        if invalid_pct >= config.INVALID_PCT_MAX:
            findings.append({"field": field, "check": "invalid_percent",
                             "pct": invalid_pct, "threshold": config.INVALID_PCT_MAX, "severity": "high"})
    return findings


# ── baselines + alert persistence ────────────────────────────────────────────
def load_baselines():
    """{(integration, stream): inferred_schema} from schema_fingerprints.

    On duplicate rows for a pair, the most recently updated wins."""
    rows = arcade.query(
        "SELECT integration, stream, inferred_schema, updated_at "
        "FROM schema_fingerprints ORDER BY updated_at ASC"
    )
    out = {}
    for r in rows:
        integ, stream = r.get("integration"), r.get("stream")
        schema = r.get("inferred_schema")
        if isinstance(schema, str):
            try:
                schema = json.loads(schema)
            except Exception:
                continue
        if integ and stream and isinstance(schema, dict):
            out[(integ, stream)] = schema  # later (newer) overwrites earlier
    return out


def _signature(alert_type, scope, findings):
    blob = json.dumps({"t": alert_type, "s": scope, "f": findings}, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def _open_signatures(scope, alert_type):
    rows = arcade.query(
        "SELECT payload FROM pipeline_alerts "
        "WHERE scope = :sc AND alert_type = :at AND status = 'open'",
        {"sc": scope, "at": alert_type},
    )
    sigs = set()
    for r in rows:
        try:
            sigs.add((json.loads(r.get("payload") or "{}")).get("signature"))
        except Exception:
            pass
    return sigs


def write_alert(alert_type, subtype, scope, severity, related_id, payload_obj, dry_run):
    sig = payload_obj.get("signature")
    if sig and sig in _open_signatures(scope, alert_type):
        return "skipped"  # identical open alert already present
    if dry_run:
        return "would_write"
    arcade.command(
        "INSERT INTO pipeline_alerts SET "
        "alert_id = :aid, alert_type = :at, subtype = :sub, scope = :sc, "
        "severity = :sev, status = 'open', related_id = :rel, payload = :pl, created_at = :c",
        {
            "aid": str(uuid.uuid4()),
            "at": alert_type,
            "sub": subtype,
            "sc": scope,
            "sev": severity,
            "rel": related_id or "",
            "pl": json.dumps(payload_obj, ensure_ascii=False, default=str),
            "c": now_iso(),
        },
    )
    return "written"


# ── orchestrator ─────────────────────────────────────────────────────────────
def run(dry_run=False, only=None):
    """Scan every (integration, stream) in integration_raw.

    `only` optionally restricts to an iterable of (integration, stream) tuples.
    Returns a summary dict; writes pipeline_alerts unless dry_run."""
    pairs = arcade.query(
        "SELECT integration, stream, count(*) as c FROM integration_raw "
        "WHERE record_status IS NULL OR record_status <> 'superseded' "
        "GROUP BY integration, stream"
    )
    baselines = load_baselines()

    summary = {
        "dry_run": dry_run,
        "pairs_total": 0,
        "pairs_checked": 0,
        "no_baseline": 0,
        "drift_alerts": {"written": 0, "would_write": 0, "skipped": 0},
        "quality_alerts": {"written": 0, "would_write": 0, "skipped": 0},
        "findings": [],
    }

    cap = int(config.SAMPLE_CAP)
    for pair in pairs:
        integ, stream = pair.get("integration"), pair.get("stream")
        total = int(pair.get("c") or 0)
        if not integ or not stream or total == 0:
            continue
        summary["pairs_total"] += 1
        if only is not None and (integ, stream) not in set(only):
            continue
        summary["pairs_checked"] += 1
        scope = f"{integ}:{stream}"

        rows = arcade.query(
            "SELECT raw_id, integration, stream, external_id, content_hash, payload "
            "FROM integration_raw WHERE integration = :i AND stream = :s "
            "AND (record_status IS NULL OR record_status <> 'superseded') "
            f"LIMIT {cap}",
            {"i": integ, "s": stream},
        )
        sampled = len(rows) < total

        # 1) schema drift (only meaningful when a baseline exists)
        drift_findings = []
        if (integ, stream) in baselines:
            current = infer_schema([r.get("payload") for r in rows])
            if current is not None:
                drift_findings = diff_schema(baselines[(integ, stream)], current)
        else:
            summary["no_baseline"] += 1

        if drift_findings:
            severity = _max_severity(drift_findings)
            worst = max(drift_findings, key=lambda f: _SEV_RANK[_KIND_SEVERITY.get(f["kind"], "low")])
            payload = {
                "integration": integ, "stream": stream, "total": total, "sampled": sampled,
                "findings": drift_findings,
            }
            payload["signature"] = _signature(ALERT_SCHEMA_DRIFT, scope, drift_findings)
            res = write_alert(ALERT_SCHEMA_DRIFT, worst["kind"], scope, severity,
                              worst["path"], payload, dry_run)
            summary["drift_alerts"][res] = summary["drift_alerts"].get(res, 0) + 1
            summary["findings"].append({"scope": scope, "type": ALERT_SCHEMA_DRIFT,
                                        "severity": severity, "result": res, "detail": drift_findings})

        # 2) data-quality assertions
        quality_findings = assess_quality(rows)
        if quality_findings:
            severity = _max_severity(quality_findings, kind_key="severity")
            worst = quality_findings[0]
            payload = {
                "integration": integ, "stream": stream, "total": total, "sampled": sampled,
                "findings": quality_findings,
            }
            payload["signature"] = _signature(ALERT_DATA_QUALITY, scope, quality_findings)
            res = write_alert(ALERT_DATA_QUALITY, worst["check"], scope, severity,
                              worst["field"], payload, dry_run)
            summary["quality_alerts"][res] = summary["quality_alerts"].get(res, 0) + 1
            summary["findings"].append({"scope": scope, "type": ALERT_DATA_QUALITY,
                                        "severity": severity, "result": res, "detail": quality_findings})

    return summary


def main():
    ap = argparse.ArgumentParser(description="Stage 0 · schema-drift + data-quality watchdog")
    ap.add_argument("--dry-run", action="store_true", help="compute findings without writing alerts")
    args = ap.parse_args()
    summary = run(dry_run=args.dry_run)
    print(json.dumps(summary, indent=2, default=str))


if __name__ == "__main__":
    main()
