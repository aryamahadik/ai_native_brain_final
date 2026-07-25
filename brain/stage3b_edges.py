"""§3b · DEFERRED WEAK EDGES — TEMPORAL_NEAR / REFERENCES / SIMILAR_TO.

Rank-not-assert edges (CLAUDE.md §5): they're already trust-weighted (config.EDGE_TRUST)
and the read path is pre-wired for them, but stage3 never materialized them. This stage
writes them, grounded:
  • TEMPORAL_NEAR — two signals within a time window (CROSS-INTEGRATION only — that's the
    valuable deploy→error-spike→charges chain; intra-stream proximity is noise + explosive).
  • REFERENCES   — a signal whose text contains a literal id (PR#/ticket/sha) that is
    another signal's external_id (the literal-text grounding).
  • SIMILAR_TO   — EmbeddingGemma cosine kNN ≥ θ over the stored signal vectors.

Every edge carries evidence + provenance. Runs ONLY when config.WRITE_DEFERRED_EDGES
(default off → no-op, so a default brain run is unchanged). Idempotent: reset() deletes
only these three edge types, never the §3 hard backbone. Read side admits them to PPR via
the SEPARATE config.PPR_ADMIT_WEAK_EDGES flag, so even after this writes them the frozen
read path is identical until that flips.
"""
import json
import re
import uuid
from datetime import datetime, timezone, timedelta

import numpy as np

from . import arcade, config
from .read.graph import _to_dt, _collect_scalars, _TS_PRIORITY

_REF_RE = re.compile(r"(?:pr\s*#?\s*\d+|#\d+|[a-z]{2,6}-\d+|\b[0-9a-f]{7,40}\b)", re.I)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    """Delete ONLY the three weak edge types (the §3 hard backbone is untouched)."""
    arcade.command("DELETE FROM kg_edges WHERE edge_type IN "
                   "['TEMPORAL_NEAR', 'REFERENCES', 'SIMILAR_TO']")


def _fetch_all(select, order_col):
    out, skip = [], 0
    while True:
        rows = arcade.query(f"{select} ORDER BY {order_col} SKIP {skip} LIMIT 2000")
        if not rows:
            break
        out.extend(rows)
        if len(rows) < 2000:
            break
        skip += 2000
    return out


def _ts(sf):
    scalars = {}
    _collect_scalars(sf, scalars, depth=0, max_depth=2)
    for key in _TS_PRIORITY:
        if key in scalars:
            dt = _to_dt(scalars[key])
            if dt is not None:
                return dt
    return None


def _norm_ref(rid):
    rid = rid.lower().strip()
    rid = re.sub(r"^pr\s*#?\s*", "", rid)
    return rid.lstrip("#")


_REF_KEY_FIELDS = ("key", "iid", "number", "identifier", "shortid", "id")


def _ref_keys(sf, ext):
    """Human-facing ids a 'see X' reference could name: external_id PLUS jira key / gitlab
    iid / github number / linear identifier / sentry shortId (lowercased, '#' stripped). The
    external_id alone is the INTERNAL id, which text refs (AT-355, #831, ENG-216) never match."""
    keys = set()
    if ext:
        e = str(ext).lower().strip()
        if e:
            keys.add(e)
            keys.add(e.lstrip("#"))
    scalars = {}
    _collect_scalars(sf, scalars, depth=0, max_depth=2)
    for f in _REF_KEY_FIELDS:
        if f in scalars:
            v = str(scalars[f]).lower().strip()
            if v:
                keys.add(v)
                keys.add(v.lstrip("#"))
    return {k for k in keys if len(k) >= 2}


def _create_edge(frm, to, edge_type, predicate, evidence, conf, src):
    arcade.command(
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, "
        "predicate=:p, evidence_span=:ev, confidence=:c, source_signal_id=:s, "
        "status='active', valid_from=:vf, from_node_id=:f, to_node_id=:t",   # indexed endpoints, see stage3_kg._edge_stmt
        {"f": frm, "t": to, "eid": str(uuid.uuid4()), "et": edge_type, "p": predicate,
         "ev": (evidence or "")[:300], "c": conf, "s": src, "vf": now_iso()})


def _load_signal_nodes():
    """Signals that are KG nodes (those §3 wrote), with parsed fields + timestamp + vector."""
    node_ids = {r["node_id"] for r in _fetch_all(
        "SELECT node_id FROM kg_nodes WHERE node_type='signal'", "node_id")}
    rows = []
    for r in _fetch_all("SELECT signal_id, integration, normalized_text, structured_fields, "
                        "external_id, embedding FROM signal_clean", "signal_id"):
        sid = r.get("signal_id")
        if sid not in node_ids:
            continue
        sf = r.get("structured_fields")
        if isinstance(sf, str):
            try:
                sf = json.loads(sf)
            except Exception:
                sf = {}
        if not isinstance(sf, dict):
            sf = {}
        emb = r.get("embedding")
        if isinstance(emb, str):
            try:
                emb = json.loads(emb)
            except Exception:
                emb = None
        vec = (np.asarray(emb, "float32")
               if isinstance(emb, list) and len(emb) == config.EMBED_DIM else None)
        rows.append({"sid": sid, "integration": (r.get("integration") or "").lower(),
                     "nt": r.get("normalized_text") or "", "ext": r.get("external_id"),
                     "refkeys": _ref_keys(sf, r.get("external_id")),
                     "ts": _ts(sf), "emb": vec})
    return rows


def _temporal(rows):
    """Cross-integration signals within DEFERRED_TEMPORAL_WINDOW_H, capped per signal."""
    # content gate: only link TEXT-BEARING (narrative) events — linking every telemetry stub
    # by time floods the graph (the review measured 33k noise edges); telemetry impact is a
    # query-time event-scan concern, not a stored temporal edge.
    timed = sorted((r for r in rows if r["ts"] and len((r["nt"] or "").split()) >= 3),
                   key=lambda r: r["ts"])
    win = timedelta(hours=config.DEFERRED_TEMPORAL_WINDOW_H)
    trust = config.EDGE_TRUST.get("TEMPORAL_NEAR", 0.4)
    n = 0
    for i, a in enumerate(timed):
        cnt = 0
        for b in timed[i + 1:]:
            if b["ts"] - a["ts"] > win:
                break
            if b["integration"] == a["integration"]:
                continue   # cross-tool correlation only
            _create_edge(a["sid"], b["sid"], "TEMPORAL_NEAR", "temporal_near",
                         f"{a['ts'].isoformat()[:19]} ~ {b['ts'].isoformat()[:19]}", trust, a["sid"])
            n += 1
            cnt += 1
            if cnt >= config.DEFERRED_TEMPORAL_MAX_PER:
                break
    return n


def _references(rows):
    """Literal id in a signal's text → the signal whose external_id is that id."""
    by_ext = {}
    for r in rows:
        for k in r["refkeys"]:
            by_ext.setdefault(k, []).append(r["sid"])
    trust = config.EDGE_TRUST.get("REFERENCES", 1.0)
    n = 0
    for r in rows:
        ids = {_norm_ref(m.group(0)) for m in _REF_RE.finditer(r["nt"])}
        cnt = 0
        for rid in ids:
            if not rid or len(rid) < 2:
                continue
            for tgt in by_ext.get(rid, []):
                if tgt == r["sid"]:
                    continue
                _create_edge(r["sid"], tgt, "REFERENCES", "references", rid, trust, r["sid"])
                n += 1
                cnt += 1
                if cnt >= config.DEFERRED_REF_MAX_PER:
                    break
            if cnt >= config.DEFERRED_REF_MAX_PER:
                break
    return n


def _similar(rows):
    """EmbeddingGemma cosine kNN ≥ θ over stored vectors (undirected, deduped, capped)."""
    # content gate (mirrors stage4 geometry gate): only narrative records — a templated
    # structured stub embeds near the dense centroid as NOISE (the review found 83% of
    # SIMILAR_TO edges joined two stubs, many cosine=1.000 on identical templates).
    embs = [r for r in rows if r["emb"] is not None and len((r["nt"] or "").split()) >= 3]
    if len(embs) < 2:
        return 0
    mat = np.stack([r["emb"] for r in embs])
    mat = mat / (np.linalg.norm(mat, axis=1, keepdims=True) + 1e-9)
    thr = config.DEFERRED_SIMILAR_COSINE
    trust = config.EDGE_TRUST.get("SIMILAR_TO", 0.5)
    seen, n = set(), 0
    for i in range(len(embs)):
        sims = mat @ mat[i]
        order = np.argsort(-sims)
        cnt = 0
        for j in order:
            if j == i:
                continue
            if sims[j] < thr:
                break
            a, b = embs[i]["sid"], embs[j]["sid"]
            key = (a, b) if a < b else (b, a)
            if key in seen:
                continue
            seen.add(key)
            _create_edge(a, b, "SIMILAR_TO", "similar_to", f"cosine={float(sims[j]):.3f}", trust, a)
            n += 1
            cnt += 1
            if cnt >= config.DEFERRED_SIMILAR_MAX_PER:
                break
    return n


def run(dry_run=False, do_reset=False):
    if not config.WRITE_DEFERRED_EDGES:
        return {"skipped": "WRITE_DEFERRED_EDGES off (set BRAIN_WRITE_DEFERRED_EDGES=1 to enable)"}
    rows = _load_signal_nodes()
    if dry_run:
        return {"signals": len(rows), "dry_run": True}
    if do_reset:
        reset()
    return {"signals": len(rows), "temporal_near": _temporal(rows),
            "references": _references(rows), "similar_to": _similar(rows)}


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--reset", action="store_true")
    args = ap.parse_args()
    if args.reset and not args.dry_run:
        reset()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=False), default=str, indent=2))


if __name__ == "__main__":
    main()
