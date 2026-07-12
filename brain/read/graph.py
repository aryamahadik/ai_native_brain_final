"""In-memory KG read layer — load atmos_kg ONCE, reuse across every read stage.

PURE READ. The whole graph is small (~2.9k nodes, ~13.5k edges, ~9 MB of 768-d
vectors), so we pull it into memory once and serve every stage from there: no
per-stage round-trips, fast cosine over numpy matrices, instant neighbor lookups,
and a networkx graph ready for Personalized PageRank.

What it exposes
  • nodes / edges / adjacency, with edge-trust + hub-penalty weights baked in
  • node_text() / node_context() — what a scorer or juror actually reads
  • cosine top-k over topics / entities / signals (one shared 768-d space)
  • signal_timestamp() — the REAL event time, parsed from structured_fields at query
    time (per-integration field knowledge, read-only). The KG stores no event clock,
    so temporal reasoning is derived here, never stored (P2).

Timestamps span all 18 integrations (jira `created`, stripe `created` epoch, slack
`ts`, amplitude `event_time`, sentry `dateCreated`, gdrive `createdTime`, …) — we
know the FIELD NAMES, we read the real VALUES.
"""
import json
import math
from datetime import datetime, timezone

import numpy as np

from .. import arcade, config

# ── graph scope for PPR: the DATA graph only. R2 enters through topics (including
# score-carrying TOPIC_AFFINITY links), then PPR traverses only evidence-bearing
# signal/entity edges. This prevents a broad topic hub from manufacturing a path. ─
def _PPR_EDGE_OK(et):
    if et in ("MENTIONS", "SHARED_ENTITY") or et.startswith("REL_"):
        return True
    # §3b weak edges join PPR only when admitted (separate flag, default off → the frozen
    # read path is identical even with the edges present in kg_edges).
    return bool(config.PPR_ADMIT_WEAK_EDGES) and et in ("REFERENCES", "SIMILAR_TO", "TEMPORAL_NEAR")

# ── timestamp field knowledge (creation/event time preferred over modified) ──────
# Keys are matched SEPARATOR-INSENSITIVELY: "created_at" / "createdAt" / "createdat"
# all canonicalize to "createdat", so one entry covers every casing the 18
# integrations use (jira `created`, linear `createdAt`, gdrive `createdTime`, sentry
# `dateCreated`, teams `createdDateTime`, notion `last_edited_time`, …). Creation/
# event time wins over modification time (we want WHEN IT HAPPENED).
def _canon_key(k):
    return "".join(ch for ch in str(k).lower() if ch.isalnum())


_TS_PRIORITY_HUMAN = [
    "created", "created_at", "created_time", "created_date_time", "date_created",
    "event_time", "client_event_time", "server_event_time", "occurred_at",
    "date_happened", "first_seen", "authored_date", "committed_date", "pushed_at",
    "completed_at", "resolved_at", "closed_at", "sent_at", "posted_at", "triggered_at",
    "detected_at", "opened_at", "timestamp", "timestamp_ms", "time", "ts", "event_ts",
    "datetime", "when", "date", "start", "start_time",
    # modification time as a last resort
    "updated", "updated_at", "modified_time", "last_modified", "last_edited_time",
    "last_seen", "date_updated", "edited",
]
_TS_PRIORITY = []
_seen_ck = set()
for _k in _TS_PRIORITY_HUMAN:
    _ck = _canon_key(_k)
    if _ck and _ck not in _seen_ck:
        _seen_ck.add(_ck)
        _TS_PRIORITY.append(_ck)
_TS_SET = set(_TS_PRIORITY)


def _to_dt(value):
    """Parse an epoch (s or ms) / ISO-8601 / slack-ts value → aware UTC datetime|None."""
    if value is None:
        return None
    # numeric epoch (int/float, or a digit/float string like slack "ts")
    if isinstance(value, (int, float)) or (isinstance(value, str) and _is_epochish(value)):
        try:
            v = float(value)
        except (TypeError, ValueError):
            return None
        if v <= 0:
            return None
        if abs(v) > 1e11:        # milliseconds → seconds
            v /= 1000.0
        if not (9.46e8 <= v <= 4.10e9):   # sane window ~2000-2099
            return None
        try:
            return datetime.fromtimestamp(v, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        try:
            s2 = s.replace("Z", "+00:00") if s.endswith("Z") else s
            dt = datetime.fromisoformat(s2)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _is_epochish(s):
    s = s.strip()
    if not s:
        return False
    body = s[1:] if s[0] in "+-" else s
    return body.replace(".", "", 1).isdigit()


def _norm(mat):
    """L2-normalize rows (defensive — vectors are already normalized on write)."""
    if mat.size == 0:
        return mat
    n = np.linalg.norm(mat, axis=1, keepdims=True)
    n[n == 0] = 1.0
    return mat / n


def _fetch_all(select_sql, order_field, batch=2000):
    """Paginate a SELECT by a stable unique field so we never silently truncate."""
    out, skip = [], 0
    while True:
        rows = arcade.query(f"{select_sql} ORDER BY {order_field} SKIP {skip} LIMIT {batch}")
        if not rows:
            break
        out.extend(rows)
        if len(rows) < batch:
            break
        skip += batch
    return out


class KG:
    """The loaded knowledge graph. One instance, reused for the whole investigation."""

    def __init__(self):
        self.nodes = {}          # node_id -> props (incl 'emb': np.ndarray|None)
        self.edges = []          # list of edge dicts
        self.adj = {}            # node_id -> list of (neighbor_id, edge_idx)
        self.facts = {}          # node_id -> list of fact dicts
        self.signals = {}        # signal_id -> signal_clean row (structured_fields parsed)
        self._ts_cache = {}      # signal_id -> datetime|None
        self.g = None            # networkx.Graph (data graph, weighted) for PPR
        self.comp_id = {}        # node_id -> connected-component index (cached at load)
        self._sig_by_int = None  # integration -> {signal_id} (lazy)
        self.topic_ids, self.topic_mat = [], np.zeros((0, config.EMBED_DIM), "float32")
        self.entity_ids, self.entity_mat = [], np.zeros((0, config.EMBED_DIM), "float32")
        self.signal_ids, self.signal_mat = [], np.zeros((0, config.EMBED_DIM), "float32")
        self.stats = {}

    # ── load ────────────────────────────────────────────────────────────────────
    def load(self):
        self._load_nodes()
        self._load_edges()
        self._load_facts()
        self._load_signals()
        self._build_matrices()
        self._build_ppr_graph()
        # G3: surface an under-populated KG (schema-only clone, mid-rebuild, or a failed
        # §3 write) so it's diagnosable instead of silently looking like "no evidence".
        if self.looks_empty():
            import sys
            print(f"[graph] WARNING: KG looks under-populated "
                  f"(nodes={self.stats.get('nodes', 0)}, edges={self.stats.get('edges', 0)}, "
                  f"signals={self.stats.get('signals', 0)}) — investigations cannot find "
                  f"grounded evidence. Is atmos_kg built and not mid-rebuild?",
                  file=sys.stderr, flush=True)
        return self

    def looks_empty(self):
        """True if the KG has no nodes or no edges — lets the read path distinguish a
        genuinely empty/unbuilt graph from a real 'no evidence for this query' result."""
        return self.stats.get("nodes", 0) == 0 or self.stats.get("edges", 0) == 0

    def _emb(self, raw):
        # ArcadeDB returns the 768-d vector as a JSON STRING ("[-0.19, ...]"), so
        # decode it before turning it into a numpy row.
        if raw is None:
            return None
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except Exception:
                return None
        if not isinstance(raw, list):
            return None
        try:
            a = np.asarray(raw, dtype="float32")
            return a if a.shape == (config.EMBED_DIM,) else None
        except Exception:
            return None

    def _load_nodes(self):
        rows = _fetch_all(
            "SELECT node_id, node_type, entity_type, label, integration, stream, route, evidence_role, "
            "keywords, member_count, canonical_key, aliases, source_count, embedding "
            "FROM kg_nodes", "node_id")
        for r in rows:
            nid = r.get("node_id")
            if not nid:
                continue
            r["emb"] = self._emb(r.pop("embedding", None))
            self.nodes[nid] = r
            self.adj[nid] = []
        self.stats["nodes"] = len(self.nodes)

    def _load_edges(self):
        rows = _fetch_all(
            "SELECT edge_id, edge_type, predicate, confidence, evidence_span, method, score, "
            "source_signal_id, status, outV().node_id AS from_id, inV().node_id AS to_id "
            "FROM kg_edges WHERE status = 'active'", "edge_id")
        for r in rows:
            f, t = r.get("from_id"), r.get("to_id")
            if not f or not t or f not in self.nodes or t not in self.nodes:
                continue  # drop dangling edges
            idx = len(self.edges)
            self.edges.append(r)
            self.adj[f].append((t, idx))
            self.adj[t].append((f, idx))   # undirected for traversal/relevance
        self.stats["edges"] = len(self.edges)

    def _load_facts(self):
        rows = _fetch_all(
            "SELECT node_id, predicate, value, evidence_span, confidence, check_passed, "
            "source_signal_id FROM kg_node_facts", "node_id")
        for r in rows:
            self.facts.setdefault(r.get("node_id"), []).append(r)
        self.stats["facts"] = sum(len(v) for v in self.facts.values())

    def _load_signals(self):
        rows = _fetch_all(
            "SELECT signal_id, normalized_text, embed_text, structured_fields, integration, "
            "stream, route, external_id FROM signal_clean", "signal_id")
        for r in rows:
            sf = r.get("structured_fields")
            if isinstance(sf, str):
                try:
                    r["structured_fields"] = json.loads(sf)
                except Exception:
                    r["structured_fields"] = {}
            elif not isinstance(sf, dict):
                r["structured_fields"] = {}
            self.signals[r["signal_id"]] = r
        self.stats["signals"] = len(self.signals)

    def _build_matrices(self):
        def mat(node_type):
            ids, vecs = [], []
            for nid, n in self.nodes.items():
                if n.get("node_type") == node_type and n.get("emb") is not None:
                    ids.append(nid)
                    vecs.append(n["emb"])
            m = _norm(np.asarray(vecs, "float32")) if vecs else np.zeros((0, config.EMBED_DIM), "float32")
            return ids, m
        self.topic_ids, self.topic_mat = mat("topic")
        self.entity_ids, self.entity_mat = mat("entity")
        self.signal_ids, self.signal_mat = mat("signal")
        # umbrellas folded into the topic matrix for scope (they're entry points too)
        u_ids, u_vecs = [], []
        for nid, n in self.nodes.items():
            if n.get("node_type") == "umbrella" and n.get("emb") is not None:
                u_ids.append(nid)
                u_vecs.append(n["emb"])
        if u_vecs:
            self.topic_ids = self.topic_ids + u_ids
            self.topic_mat = np.vstack([self.topic_mat, _norm(np.asarray(u_vecs, "float32"))])

    def _build_ppr_graph(self):
        import networkx as nx
        g = nx.Graph()
        for nid, n in self.nodes.items():
            if n.get("node_type") in ("signal", "entity"):
                g.add_node(nid)
        # raw degree (multiplicity) for the hub penalty
        deg = {}
        keep = []
        for e in self.edges:
            et = e.get("edge_type", "")
            if not _PPR_EDGE_OK(et):
                continue
            f, t = e["from_id"], e["to_id"]
            if f not in g or t not in g:
                continue
            deg[f] = deg.get(f, 0) + 1
            deg[t] = deg.get(t, 0) + 1
            keep.append((f, t, et))
        hubp = config.PPR_HUB_PENALTY
        for f, t, et in keep:
            base = edge_trust(et)
            # damp edges that touch a hub: divide by (1+ln(deg))^penalty of the heavier end
            hub = max(deg.get(f, 1), deg.get(t, 1))
            w = base / ((1.0 + math.log(1 + hub)) ** hubp)
            if g.has_edge(f, t):
                g[f][t]["weight"] += w   # parallel edges accumulate relevance
            else:
                g.add_edge(f, t, weight=w)
        # edge COST (low = well-trusted) for the PCST/Steiner bounding in R7
        for _u, _v, d in g.edges(data=True):
            w = d.get("weight", 0.01)
            d["cost"] = (1.0 / w) if w > 0 else 100.0
        # cache connected-component ids — query-invariant, reused by R7 bound so it
        # doesn't recompute components on every investigation.
        self.comp_id = {}
        for i, comp in enumerate(nx.connected_components(g)):
            for n in comp:
                self.comp_id[n] = i
        self.g = g
        self.stats["ppr_nodes"] = g.number_of_nodes()
        self.stats["ppr_edges"] = g.number_of_edges()

    # ── accessors ────────────────────────────────────────────────────────────────
    def get(self, nid):
        return self.nodes.get(nid)

    def node_type(self, nid):
        n = self.nodes.get(nid)
        return n.get("node_type") if n else None

    def is_signal(self, nid):
        return self.node_type(nid) == "signal"

    def is_entity(self, nid):
        return self.node_type(nid) == "entity"

    def neighbors(self, nid, edge_types=None):
        """List of (neighbor_id, edge_dict). Optional edge_type filter (exact or
        'REL_' prefix match)."""
        out = []
        for nbr, eidx in self.adj.get(nid, []):
            e = self.edges[eidx]
            et = e.get("edge_type", "")
            if edge_types:
                if not any(et == f or (f == "REL_" and et.startswith("REL_")) for f in edge_types):
                    continue
            out.append((nbr, e))
        return out

    def label(self, nid):
        n = self.nodes.get(nid) or {}
        # For a structured signal the stored label is the bare stream name ("events",
        # "users", "monitors") — useless in anchors/citations. Prefer the record's real
        # content (normalized_text, or the templated embed_text for structured stubs) so
        # the user sees "amplitude events. Checkout Error, Android…" not "events".
        if n.get("node_type") == "signal":
            s = self.signals.get(nid) or {}
            txt = (s.get("normalized_text") or "").strip()
            if len(txt) < 8:
                txt = (s.get("embed_text") or "").strip()
            if len(txt) >= 8:
                return _clip(_clean(txt), 90)
        return _clean(n.get("label") or nid)

    def signals_for_integration(self, integration):
        """Set of signal node_ids belonging to an integration (lazy, cached)."""
        if self._sig_by_int is None:
            self._sig_by_int = {}
            for sid, s in self.signals.items():
                self._sig_by_int.setdefault((s.get("integration") or "").lower(), set()).add(sid)
        return self._sig_by_int.get((integration or "").lower(), set())

    def node_text(self, nid, max_chars=None):
        """The text a scorer/juror reads for this node."""
        max_chars = max_chars or config.JURY_NODE_TEXT_MAX
        n = self.nodes.get(nid)
        if not n:
            return ""
        nt = n.get("node_type")
        if nt == "signal":
            s = self.signals.get(nid) or {}
            txt = (s.get("normalized_text") or "").strip()
            if len(txt) < 8:
                txt = (s.get("embed_text") or n.get("label") or "").strip()
            facts = self._facts_phrase(nid)
            head = f"[{s.get('integration', n.get('integration',''))}/{s.get('stream', n.get('stream',''))}] "
            body = (txt + (("  " + facts) if facts else "")).strip()
            return _clip(head + body, max_chars)
        if nt == "entity":
            facts = self._facts_phrase(nid)
            base = f"{n.get('entity_type','entity')}: {_clean(n.get('label',''))}"
            return _clip(base + (("  " + facts) if facts else ""), max_chars)
        # topic / umbrella
        kw = n.get("keywords") or []
        if isinstance(kw, str):
            try:
                kw = json.loads(kw)
            except Exception:
                kw = [kw]
        return _clip(f"{_clean(n.get('label',''))}. keywords: {', '.join(kw[:8])}", max_chars)

    def _facts_phrase(self, nid, limit=6):
        out = []
        for f in (self.facts.get(nid) or [])[:limit]:
            p = str(f.get("predicate", "")).replace("_", " ")
            v = f.get("value")
            if v not in (None, "", []):
                out.append(f"{p} {v}")
        return ("; ".join(out)) if out else ""

    def node_context(self, nid, max_neighbors=8):
        """Rich dict for a juror: label, type, text, integration, a few facts, and a
        compact view of its strongest edges (so the juror can reason about links)."""
        n = self.nodes.get(nid) or {}
        nt = n.get("node_type")
        edges = []
        # show strongest edges first (by trust)
        nbrs = sorted(self.neighbors(nid), key=lambda x: -edge_trust(x[1].get("edge_type", "")))
        for nbr, e in nbrs[:max_neighbors]:
            edges.append(f"{e.get('edge_type','')} → {self.label(nbr)}")
        return {
            "id": nid,
            "type": nt,
            "entity_type": n.get("entity_type"),
            "label": _clean(n.get("label", "")),
            "integration": n.get("integration"),
            "stream": n.get("stream"),
            "text": self.node_text(nid),
            "edges": edges,
        }

    def node_brief(self, nid):
        """Short citation-friendly descriptor."""
        n = self.nodes.get(nid) or {}
        nt = n.get("node_type")
        if nt == "signal":
            return {"id": nid, "type": "signal", "label": _clip(_clean(n.get("label", "")), 90),
                    "integration": n.get("integration"), "stream": n.get("stream")}
        if nt == "entity":
            return {"id": nid, "type": "entity", "entity_type": n.get("entity_type"),
                    "label": _clean(n.get("label", ""))}
        return {"id": nid, "type": nt, "label": _clean(n.get("label", ""))}

    def structured_fields(self, signal_id):
        return (self.signals.get(signal_id) or {}).get("structured_fields") or {}

    # ── timestamps (derived at query time, never stored) ─────────────────────────
    def signal_timestamp(self, signal_id):
        """Best real event timestamp for a signal, parsed from its structured_fields.
        Returns an aware UTC datetime or None. Cached per signal."""
        if signal_id in self._ts_cache:
            return self._ts_cache[signal_id]
        sf = self.structured_fields(signal_id)
        scalars = {}
        _collect_scalars(sf, scalars, depth=0, max_depth=2)
        dt = None
        for key in _TS_PRIORITY:
            if key in scalars:
                dt = _to_dt(scalars[key])
                if dt is not None:
                    break
        self._ts_cache[signal_id] = dt
        return dt

    # ── cosine top-k (one shared 768-d space) ────────────────────────────────────
    def _topk(self, qvec, ids, mat, k, restrict=None):
        if mat.shape[0] == 0 or qvec is None:
            return []
        q = qvec.astype("float32")
        q = q / (np.linalg.norm(q) or 1.0)
        sims = mat @ q
        order = np.argsort(-sims)
        out = []
        for i in order:
            nid = ids[i]
            if restrict is not None and nid not in restrict:
                continue
            out.append((nid, float(sims[i])))
            if len(out) >= k:
                break
        return out

    def topk_topics(self, qvec, k=5):
        return self._topk(qvec, self.topic_ids, self.topic_mat, k)

    def topk_entities(self, qvec, k=10, restrict=None):
        return self._topk(qvec, self.entity_ids, self.entity_mat, k, restrict)

    def topk_signals(self, qvec, k=10, restrict=None):
        return self._topk(qvec, self.signal_ids, self.signal_mat, k, restrict)

    def cosine_to(self, qvec, nid):
        n = self.nodes.get(nid)
        if not n or n.get("emb") is None or qvec is None:
            return 0.0
        a = n["emb"]
        return float(np.dot(a, qvec) / ((np.linalg.norm(a) or 1.0) * (np.linalg.norm(qvec) or 1.0)))


# ── module-level helpers ─────────────────────────────────────────────────────────
def edge_trust(edge_type):
    et = edge_type or ""
    if et in config.EDGE_TRUST:
        return config.EDGE_TRUST[et]
    if et.startswith("REL_"):
        return config.EDGE_TRUST.get("REL_", config.EDGE_TRUST_DEFAULT)
    return config.EDGE_TRUST_DEFAULT


def _clean(s):
    """Strip leaked markdown bold/italics from labels (same hygiene as the frontend)."""
    s = str(s or "")
    return s.replace("**", "").replace("__", "").strip()


def _clip(s, n):
    s = (s or "").strip()
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0] + "…"


def _collect_scalars(obj, out, depth, max_depth):
    """BFS-ish shallow collect of {lowercased_key: scalar} from a nested dict, shallow
    keys win (creation time usually lives near the top)."""
    if depth > max_depth or not isinstance(obj, dict):
        return
    nested = []
    for k, v in obj.items():
        ck = _canon_key(k)
        if isinstance(v, (str, int, float)) and ck in _TS_SET and ck not in out:
            out[ck] = v
        elif isinstance(v, dict):
            nested.append(v)
        elif isinstance(v, list):
            nested.extend([x for x in v if isinstance(x, dict)][:3])
    for v in nested:
        _collect_scalars(v, out, depth + 1, max_depth)


# ── cached singleton ───────────────────────────────────────────────────────────
_KG = None
_CACHE_SCHEMA = 2     # evidence_role added to signal-node snapshot shape


def _signature():
    """Cheap KG-content signature (row counts) — any write-path rebuild changes it."""
    sig = []
    for q in ("SELECT count(*) AS c FROM kg_nodes",
              "SELECT count(*) AS c FROM kg_edges WHERE status = 'active'",
              "SELECT count(*) AS c FROM kg_node_facts",
              "SELECT count(*) AS c FROM signal_clean"):
        try:
            rows = arcade.query(q)
            sig.append(int((rows[0] or {}).get("c", -1)) if rows else -1)
        except Exception:
            sig.append(-1)
    return tuple(sig)


def _cache_path():
    import os
    db = os.environ.get("BRAIN_DB", "atmos_kg")
    d = config.KG_CACHE_DIR
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, f"kg_{db}_v{_CACHE_SCHEMA}.pkl")


def _load_cached(sig):
    import os, pickle
    p = _cache_path()
    if not os.path.exists(p):
        return None
    try:
        with open(p, "rb") as f:
            blob = pickle.load(f)
        if blob.get("sig") != sig:
            return None                      # KG was rewritten → stale snapshot
        return blob.get("kg")
    except Exception as e:                   # corrupt/partial file → full load
        print(f"[graph] snapshot read failed ({type(e).__name__}: {e}) — full load", flush=True)
        return None


def _save_cache(kg, sig):
    import os, pickle, tempfile
    try:
        p = _cache_path()
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=".kgtmp-")
        with os.fdopen(fd, "wb") as f:
            pickle.dump({"sig": sig, "kg": kg}, f, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, p)                   # atomic — readers never see a partial file
    except Exception as e:
        print(f"[graph] snapshot write failed ({type(e).__name__}: {e})", flush=True)


def load(reload=False):
    """Load (once) and return the KG. Reused across the whole investigation.

    Phase 4: with READ_KG_CACHE on, a pickled snapshot (validated against a cheap
    row-count signature) replaces the per-query ArcadeDB re-fetch + rebuild — ~0.2s
    instead of ~3.5s, and the cost stays flat as the corpus grows. Any KG rewrite
    changes the signature, forcing a full reload + fresh snapshot automatically."""
    global _KG
    if _KG is not None and not reload:
        return _KG
    if config.READ_KG_CACHE and not reload:
        import time as _t
        t0 = _t.time()
        sig = _signature()
        kg = _load_cached(sig)
        if kg is not None:
            print(f"[graph] KG from snapshot in {_t.time()-t0:.2f}s (sig={sig})", flush=True)
            _KG = kg
            return _KG
        _KG = KG().load()
        _save_cache(_KG, sig)
        return _KG
    _KG = KG().load()
    return _KG


if __name__ == "__main__":
    import time
    t = time.time()
    kg = load()
    print(f"loaded in {time.time()-t:.2f}s:", kg.stats)
    print("topics:", len(kg.topic_ids), "entities:", len(kg.entity_ids), "signals:", len(kg.signal_ids))
    # sample a signal node_text + timestamp across a few integrations
    seen = set()
    shown = 0
    for sid, s in kg.signals.items():
        integ = s.get("integration")
        if integ in seen:
            continue
        seen.add(integ)
        ts = kg.signal_timestamp(sid)
        print(f"\n[{integ}/{s.get('stream')}] ts={ts}")
        print("  text:", kg.node_text(sid)[:160])
        shown += 1
        if shown >= 8:
            break
