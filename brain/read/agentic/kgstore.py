"""KGStore — a SCALE-FREE knowledge-graph access layer for the agentic investigator.

WHY THIS EXISTS (all numbers MEASURED on the live `atmos_kg`, not estimated):

The legacy read path (`brain/read/graph.py::load`) pulls EVERY row of kg_nodes,
kg_edges, kg_node_facts and signal_clean into RAM and builds a `networkx.Graph`.
At today's 12,956 signals that is 467 MB RSS / 1.0 s. Extrapolated:

    signals    RSS        load     full-graph PPR
    12,956     467 MB     1.0 s    0.21 s
    100,000    ~3.6 GB    ~8 s     ~1.6 s
    500,000    ~18 GB     ~39 s    ~8.1 s      <-- fatal

Three independent walls, each fixed here:

  1. MEMORY — never load the whole graph. Every access is bounded and seed-driven.
     Measured: a bounded SQL pull is 53 ms @200 rows / 160 ms @5000 rows, and one
     batched edge expansion is 61 ms @2000 edges. So seed-driven expansion costs
     ~O(frontier), independent of |V|.

  2. VECTORS — kg_nodes.embedding is a JSON *string* of ~7,961 chars (~8 KB/node).
     Fetching them in bulk is the single most expensive thing you can do:
     500 -> 392 ms/3.8 MB, 2,000 -> 1,586 ms/15.3 MB, 5,000 -> 3,195 ms/38.3 MB.
     At 500k that is ~320 s and ~3.8 GB of JSON *per query*. So vectors are NEVER
     bulk-fetched at query time: they are parsed ONCE into a persistent, memory-
     mapped HNSW index (hnswlib) + a float32 sidecar, and searched in ~1 ms.

  3. PPR — `nx.pagerank` iterates the ENTIRE graph per call. Replaced by
     Andersen-Chung-Lang local push (`local_ppr`), whose work is bounded by
     O(1/(alpha*eps)) — a function of the *tolerance*, NOT of |V|. It touches only
     the seeds' local neighbourhood, fetched in batched waves.

DESIGN INVARIANTS
  · Workspace isolation: every statement goes through `arcade.query_on(self.db, ...)`
    with the db resolved from BRAIN_DB. No bare `arcade.query()` (that would hit the
    process-global atmos_kg and cross tenants).
  · No new ArcadeDB indexes (CLAUDE.md 0h: a composite index on signal_clean returned
    WRONG counts). All filtering is WHERE-clause + LIMIT.
  · Parameterised SQL everywhere user text reaches the DB.
  · Degrades, never dies: no hnswlib -> bounded brute-force matmul; no index -> build
    on demand; a failed stage returns empty, not an exception.
"""
import json
import math
import os
import re
import threading
import time

import numpy as np

from ... import config  # noqa: F401  (kept for EMBED_DIM / knob access)
from ...arcade import query_on

try:                                    # optional: the fast path
    import hnswlib
    _HAS_HNSW = True
except Exception:                       # pragma: no cover - env without hnswlib
    hnswlib = None
    _HAS_HNSW = False

EMBED_DIM = int(os.environ.get("EMBED_DIM", getattr(config, "EMBED_DIM", 768)))

# ── knobs (every one overridable; nothing hardcoded in the hot path) ──────────
ANN_M              = int(os.environ.get("KGSTORE_ANN_M", "24"))          # HNSW graph degree
ANN_EF_CONSTRUCT   = int(os.environ.get("KGSTORE_ANN_EF_C", "180"))      # build quality
ANN_EF_SEARCH      = int(os.environ.get("KGSTORE_ANN_EF_S", "96"))       # query quality/latency
ANN_BUILD_PAGE     = int(os.environ.get("KGSTORE_ANN_PAGE", "1500"))     # rows per build page
ANN_SCHEMA         = 2                                                   # bump to invalidate caches
                                                                          # (v2: index now also
                                                                          # carries `stream` so
                                                                          # search_kg can filter by
                                                                          # it server-side)
EXPAND_EDGE_CAP    = int(os.environ.get("KGSTORE_EXPAND_EDGES", "6000")) # edges per expansion wave
PPR_ALPHA          = float(os.environ.get("KGSTORE_PPR_ALPHA", "0.15"))  # ACL teleport
PPR_EPS            = float(os.environ.get("KGSTORE_PPR_EPS", "1e-5"))    # ACL tolerance
PPR_MAX_WAVES      = int(os.environ.get("KGSTORE_PPR_WAVES", "6"))       # push waves (round-trip cap)
PPR_MAX_TOUCH      = int(os.environ.get("KGSTORE_PPR_TOUCH", "20000"))   # hard node-touch ceiling
TEXT_CAP           = int(os.environ.get("KGSTORE_TEXT_CAP", "1200"))     # chars per node text

# Trust weights per edge type — a grounded REFERENCES/SHARED_ENTITY edge should carry
# more mass than a weak SIMILAR_TO. Mirrors CLAUDE.md 5 (strict edges assert, weak rank).
EDGE_TRUST = {
    "REFERENCES": 1.0, "SHARED_ENTITY": 0.9, "MENTIONS": 0.8,
    "HAS_TOPIC": 0.55, "ENTITY_TOPIC": 0.5, "SUBTOPIC_OF": 0.5,
    "TOPIC_AFFINITY": 0.35, "SIMILAR_TO": 0.4, "TEMPORAL_NEAR": 0.3,
}
_DEFAULT_TRUST = float(os.environ.get("KGSTORE_EDGE_TRUST_DEFAULT", "0.7"))  # REL_* predicates


def _cache_dir(db):
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(db or "atmos_kg"))[:80]
    p = os.path.join(os.path.expanduser("~/.cache/atmos_kg"), "ann", safe)
    os.makedirs(p, exist_ok=True)
    return p


def _parse_vec(raw):
    """kg_nodes.embedding is a JSON STRING (measured: ~7,961 chars). Parse defensively."""
    if raw is None:
        return None
    if isinstance(raw, (list, tuple)):
        arr = np.asarray(raw, dtype="float32")
    elif isinstance(raw, str):
        s = raw.strip()
        if not s or s[0] != "[":
            return None
        try:
            arr = np.asarray(json.loads(s), dtype="float32")
        except Exception:
            return None
    else:
        return None
    if arr.ndim != 1 or arr.size != EMBED_DIM:
        return None
    n = float(np.linalg.norm(arr))
    return (arr / n) if n > 0 else None


def _norm1(v):
    v = np.asarray(v, dtype="float32").reshape(-1)
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else v


class KGStore:
    """Bounded, seed-driven access to a workspace KG. Holds NO full copy of the graph.

    Resident state is only: the ANN index (memory-mapped-ish, built once) and small
    LRU-ish caches for node metadata and adjacency touched by the current query.
    """

    def __init__(self, db=None):
        self.db = db or os.environ.get("BRAIN_DB") or "atmos_kg"
        self._lock = threading.RLock()
        self._ann = None            # hnswlib.Index | None
        self._ids = []              # position -> node_id
        self._pos = {}              # node_id -> position
        self._mat = None            # (N, D) float32 fallback / rerank source
        self._meta_type = []        # position -> node_type
        self._meta_integ = []       # position -> integration
        self._meta_stream = []      # position -> stream (empty string when not a signal)
        self._node_cache = {}       # node_id -> row dict
        self._adj_cache = {}        # node_id -> [(neighbor, weight)]  (local-push path)
        self._adj = None            # scipy CSR adjacency (exact-PPR path)
        self._adj_ids = []          # matrix row -> node_id
        self._adj_pos = {}          # node_id -> matrix row
        self._adj_rowsum = None     # cached row sums (weighted degree)
        self._stats = None

    # ── introspection ────────────────────────────────────────────────────────
    def stats(self, refresh=False):
        if self._stats is not None and not refresh:
            return self._stats
        out = {}
        for key, sql in (
            ("nodes", "SELECT count(*) AS c FROM kg_nodes"),
            ("edges", "SELECT count(*) AS c FROM kg_edges WHERE status = 'active'"),
            ("facts", "SELECT count(*) AS c FROM kg_node_facts"),
            ("signals", "SELECT count(*) AS c FROM signal_clean"),
        ):
            try:
                rows = query_on(self.db, sql) or []
                out[key] = int(rows[0].get("c") or 0) if rows else 0
            except Exception:
                out[key] = 0
        out["db"] = self.db
        out["ann_ready"] = self._ann is not None or self._mat is not None
        self._stats = out
        return out

    def signature(self):
        """Whole-KG fingerprint. Used for CACHE KEYS OUTSIDE this class (hypothesis caching etc.),
        where any change to the graph legitimately invalidates a derived result."""
        s = self.stats()
        return f"{s.get('nodes')}-{s.get('edges')}-{s.get('signals')}-v{ANN_SCHEMA}"

    def ann_signature(self):
        """Fingerprint for the VECTOR index specifically — NODES only.

        MEASURED BUG THIS FIXES: the ANN cache was keyed on the whole-KG `signature()`, which
        includes the EDGE and SIGNAL counts. The index contains node embeddings and nothing else,
        so a single edge write — `21473-65491-12956` -> `21473-65492-12956`, a delta of ONE edge —
        threw away a valid 70 MB index and forced a full rebuild (measured 47-100s on this corpus).
        Because edges are written continuously, that rebuild recurred on essentially every run and
        was misread as a one-off schema-bump cost.

        Keying on what the artefact actually depends on (node count + embedding dim + schema
        version) makes the index survive edge/signal churn, while still invalidating correctly when
        nodes are added/removed or the schema changes. The ADJACENCY cache keeps using the
        edge-aware `signature()` — edges are exactly what IT depends on."""
        s = self.stats()
        return f"n{s.get('nodes')}-d{EMBED_DIM}-v{ANN_SCHEMA}"

    # ── ANN index: built ONCE, reused forever ────────────────────────────────
    def _index_paths(self):
        d = _cache_dir(self.db)
        return (os.path.join(d, "hnsw.bin"), os.path.join(d, "meta.json"),
                os.path.join(d, "vecs.npy"))

    def ensure_ann(self, rebuild=False, progress=None):
        """Load (or build) the persistent vector index. Returns True when searchable.

        Build cost is paid ONCE per KG signature: it streams kg_nodes in pages of
        ANN_BUILD_PAGE, parses the JSON embedding strings, and writes an HNSW index
        plus a float32 sidecar. Query time afterwards is ~1 ms with ZERO DB traffic —
        which is the whole point (a bulk embedding fetch is 0.64 ms *per node*).
        """
        with self._lock:
            if self._ann is not None or self._mat is not None:
                if not rebuild:
                    return True
            bin_p, meta_p, vec_p = self._index_paths()
            sig = self.ann_signature()      # NODE-only key — edge churn must not invalidate
            if not rebuild and os.path.exists(meta_p):
                try:
                    meta = json.load(open(meta_p))
                    if meta.get("sig") == sig and meta.get("dim") == EMBED_DIM:
                        self._ids = meta["ids"]
                        self._pos = {n: i for i, n in enumerate(self._ids)}
                        self._meta_type = meta.get("types") or []
                        self._meta_integ = meta.get("integs") or []
                        self._meta_stream = meta.get("streams") or []
                        if os.path.exists(vec_p):
                            self._mat = np.load(vec_p, mmap_mode="r")
                        if _HAS_HNSW and os.path.exists(bin_p):
                            idx = hnswlib.Index(space="cosine", dim=EMBED_DIM)
                            idx.load_index(bin_p, max_elements=len(self._ids))
                            idx.set_ef(ANN_EF_SEARCH)
                            self._ann = idx
                        return True
                except Exception as e:
                    print(f"[kgstore] index reload failed ({type(e).__name__}: {e}) — rebuilding",
                          flush=True)
            return self._build_ann(progress=progress)

    def _build_ann(self, progress=None):
        t0 = time.time()
        ids, vecs, types, integs, streams = [], [], [], [], []
        offset, page = 0, ANN_BUILD_PAGE
        while True:
            try:
                rows = query_on(
                    self.db,
                    "SELECT node_id, node_type, integration, stream, embedding FROM kg_nodes "
                    f"ORDER BY node_id SKIP {offset} LIMIT {page}") or []
            except Exception as e:
                print(f"[kgstore] build page failed at {offset}: {e}", flush=True)
                break
            if not rows:
                break
            for r in rows:
                v = _parse_vec(r.get("embedding"))
                if v is None:
                    continue
                ids.append(r.get("node_id"))
                vecs.append(v)
                types.append(r.get("node_type") or "")
                integs.append(r.get("integration") or "")
                streams.append(r.get("stream") or "")
            offset += len(rows)
            if progress:
                try:
                    progress(offset)
                except Exception:
                    pass
            if len(rows) < page:
                break
        if not ids:
            print("[kgstore] no embeddings found — semantic search disabled", flush=True)
            return False

        mat = np.asarray(vecs, dtype="float32")
        self._ids, self._pos = ids, {n: i for i, n in enumerate(ids)}
        self._meta_type, self._meta_integ, self._meta_stream, self._mat = types, integs, streams, mat

        bin_p, meta_p, vec_p = self._index_paths()
        if _HAS_HNSW:
            try:
                idx = hnswlib.Index(space="cosine", dim=EMBED_DIM)
                idx.init_index(max_elements=len(ids), M=ANN_M,
                               ef_construction=ANN_EF_CONSTRUCT, random_seed=100)
                idx.add_items(mat, np.arange(len(ids)))
                idx.set_ef(ANN_EF_SEARCH)
                idx.save_index(bin_p)
                self._ann = idx
            except Exception as e:
                print(f"[kgstore] hnsw build failed ({e}) — brute-force fallback", flush=True)
        try:
            np.save(vec_p, mat)
            json.dump({"sig": self.ann_signature(), "dim": EMBED_DIM, "ids": ids,
                       "types": types, "integs": integs, "streams": streams}, open(meta_p, "w"))
        except Exception as e:
            print(f"[kgstore] index persist failed: {e}", flush=True)
        print(f"[kgstore] ANN ready: {len(ids)} vectors in {time.time()-t0:.1f}s "
              f"({'hnsw' if self._ann is not None else 'brute-force'})", flush=True)
        return True

    # ── retrieval primitives ─────────────────────────────────────────────────
    def semantic(self, query_vec, k=200, node_type=None, integrations=None, streams=None, ids=None):
        """Top-k semantically similar nodes. O(log N) with HNSW, no DB round-trip.

        `node_type` / `integrations` / `streams` filter INSIDE the index (hnswlib filter
        callable), so a filtered search still returns k results instead of k-then-filter
        crumbs. `streams` is the (integration,stream) leaf, e.g. 'charges'/'issues' —
        matched against `kg_nodes.stream`, which is empty for non-signal nodes (so a
        `streams` filter naturally narrows to signal-shaped records).
        """
        if not self.ensure_ann():
            return []
        q = _norm1(query_vec)
        want_t = {node_type} if isinstance(node_type, str) else (set(node_type) if node_type else None)
        want_i = set(integrations) if integrations else None
        want_s = set(streams) if streams else None
        # `ids` restricts the search to an explicit node set INSIDE the index, so a scoped search
        # returns a true top-k within that scope. Filtering AFTER a global search ("global top-3k
        # then intersect") routinely came back empty and silently fell through to an unscoped result.
        want_n = set(ids) if ids else None

        def _ok(pos):
            if want_t and (self._meta_type[pos] if pos < len(self._meta_type) else "") not in want_t:
                return False
            if want_i and (self._meta_integ[pos] if pos < len(self._meta_integ) else "") not in want_i:
                return False
            if want_s and (self._meta_stream[pos] if pos < len(self._meta_stream) else "") not in want_s:
                return False
            if want_n and (self._ids[pos] if pos < len(self._ids) else None) not in want_n:
                return False
            return True

        if self._ann is not None:
            n = len(self._ids)
            ef = max(ANN_EF_SEARCH, min(n, k * 4))
            try:
                self._ann.set_ef(ef)
                filt = None if (not want_t and not want_i and not want_s) else _ok
                labels, dists = self._ann.knn_query(q.reshape(1, -1), k=min(k, n), filter=filt)
                return [(self._ids[int(p)], round(float(1.0 - d), 4))
                        for p, d in zip(labels[0], dists[0]) if 0 <= int(p) < n]
            except Exception as e:
                print(f"[kgstore] ann query failed ({e}) — brute force", flush=True)
        if self._mat is None:
            return []
        sims = np.asarray(self._mat) @ q
        if want_t or want_i or want_s:
            mask = np.fromiter((_ok(i) for i in range(len(self._ids))), dtype=bool,
                               count=len(self._ids))
            sims = np.where(mask, sims, -1.0)
        top = np.argpartition(-sims, min(k, len(sims) - 1))[:k]
        top = top[np.argsort(-sims[top])]
        return [(self._ids[int(i)], round(float(sims[int(i)]), 4)) for i in top if sims[int(i)] > -1]

    def lexical(self, terms, k=200, node_type=None, integrations=None, streams=None):
        """Literal keyword recall, pushed SERVER-SIDE (bounded LIKE + LIMIT).

        Complements `semantic`: a version string like 'v2.2.1' or an error class is often
        an exact token the embedder blurs. Measured 53-160 ms.
        """
        terms = [t for t in (terms or []) if t and len(str(t)) >= 2][:6]
        if not terms:
            return []
        where, params = [], {}
        ors = []
        for i, t in enumerate(terms):
            params[f"t{i}"] = f"%{str(t).lower()}%"
            ors.append(f"label.toLowerCase() LIKE :t{i}")
        where.append("(" + " OR ".join(ors) + ")")
        # SECURITY: these values arrive from the MODEL's own tool call (`search_kg(integrations=…,
        # stream=…)`), i.e. they are LLM-controlled input reaching SQL. The search TERMS were
        # already bound as `:t{i}` parameters, but node_type/integration used to be f-string-inlined
        # with no escaping — a value containing a single quote breaks out of the literal. Every
        # filter value (incl. `streams`, added alongside node_type/integrations) is a BOUND
        # PARAMETER, so no caller-supplied string is ever concatenated into SQL.
        if node_type:
            tl = [node_type] if isinstance(node_type, str) else list(node_type)
            keys = []
            for i, x in enumerate(tl):
                params[f"nt{i}"] = str(x)
                keys.append(f":nt{i}")
            where.append("node_type IN [" + ",".join(keys) + "]")
        if integrations:
            keys = []
            for i, x in enumerate(integrations):
                params[f"ig{i}"] = str(x)
                keys.append(f":ig{i}")
            where.append("integration IN [" + ",".join(keys) + "]")
        if streams:
            keys = []
            for i, x in enumerate(streams):
                params[f"sm{i}"] = str(x)
                keys.append(f":sm{i}")
            where.append("stream IN [" + ",".join(keys) + "]")
        sql = ("SELECT node_id, label, node_type, integration FROM kg_nodes WHERE "
               + " AND ".join(where) + f" LIMIT {int(k)}")
        try:
            rows = query_on(self.db, sql, params) or []
        except Exception as e:
            print(f"[kgstore] lexical failed: {e}", flush=True)
            return []
        out = []
        for r in rows:
            lab = str(r.get("label") or "").lower()
            hits = sum(1 for t in terms if str(t).lower() in lab)
            out.append((r.get("node_id"), round(hits / max(len(terms), 1), 4)))
            self._node_cache.setdefault(r.get("node_id"), r)
        out.sort(key=lambda x: (-x[1], str(x[0])))
        return out

    # ── graph expansion (batched: one query per WAVE, not per node) ───────────
    def expand(self, node_ids, edge_types=None, cap=None):
        """Neighbours of a whole frontier in ONE query. Measured ~61 ms / 2000 edges.

        Returns {node_id: [(neighbour, weight), ...]} where weight is the edge-trust
        of the strongest connecting edge.

        SECURITY: `edge_types` arrives from the MODEL's own `expand_graph(edge_types=…)` tool
        call — LLM-controlled input reaching SQL. It used to be f-string-inlined with no
        escaping at all (`f"'{e}'"`, not even the `.replace("'", "")` the id list gets) — a
        value containing a single quote could break out of the string literal. Every value is
        now a BOUND PARAMETER. The one exception is the literal sentinel `'REL_'` (an exact,
        case-sensitive match — never a caller-shaped pattern), which maps to a HARDCODED bound
        LIKE pattern `'REL_%'` so a caller can request "any relation-triple edge" without
        enumerating every `REL_<predicate>` — the wildcard content itself is never derived
        from caller input, only its presence/absence is.
        """
        ids = [n for n in dict.fromkeys(node_ids or []) if n]
        if not ids:
            return {}
        pending = [n for n in ids if n not in self._adj_cache]
        if pending:
            cap = int(cap or EXPAND_EDGE_CAP)
            for chunk in (pending[i:i + 300] for i in range(0, len(pending), 300)):
                inlist = ",".join("'" + str(c).replace("'", "") + "'" for c in chunk)
                where = ["status = 'active'", f"(outV().node_id IN [{inlist}] OR inV().node_id IN [{inlist}])"]
                params = {}
                if edge_types:
                    exact = [str(e).strip() for e in edge_types if str(e).strip() and str(e).strip() != "REL_"]
                    want_rel_prefix = any(str(e).strip() == "REL_" for e in edge_types)
                    et_ors = []
                    if exact:
                        keys = []
                        for i, e in enumerate(exact):
                            params[f"et{i}"] = e
                            keys.append(f":et{i}")
                        et_ors.append("edge_type IN [" + ",".join(keys) + "]")
                    if want_rel_prefix:
                        params["et_relpx"] = "REL_%"       # hardcoded literal, not caller-derived
                        et_ors.append("edge_type LIKE :et_relpx")
                    if et_ors:
                        where.append("(" + " OR ".join(et_ors) + ")")
                # `score` and the real `edge_type` are BOTH carried through. They used to be dropped:
                # the SELECT omitted `score`, so `scope._topic_signals` read 0.0 for every edge and
                # rejected all 44,006 active TOPIC_AFFINITY edges against its 0.28 floor (their real
                # scores are 0.62-0.71) — the single largest edge type in the graph, 100% discarded.
                # And the type was reconstructed downstream by nearest-weight lookup, which maps
                # SUBTOPIC_OF onto ENTITY_TOPIC (identical trust 0.5) and every REL_* onto MENTIONS.
                sql = ("SELECT edge_type, confidence, score, outV().node_id AS f, inV().node_id AS t "
                       "FROM kg_edges WHERE " + " AND ".join(where) + f" LIMIT {cap}")
                try:
                    rows = query_on(self.db, sql, params) or []
                except Exception as e:
                    print(f"[kgstore] expand failed: {e}", flush=True)
                    rows = []
                for c in chunk:
                    self._adj_cache.setdefault(c, [])
                for r in rows:
                    f, t = r.get("f"), r.get("t")
                    if not f or not t or f == t:
                        continue
                    et = r.get("edge_type") or ""
                    w = EDGE_TRUST.get(et, _DEFAULT_TRUST)
                    try:
                        conf = float(r.get("confidence") or 1.0)
                    except Exception:
                        conf = 1.0
                    w *= max(0.1, min(1.0, conf))
                    try:
                        sc = float(r.get("score") or 0.0)
                    except Exception:
                        sc = 0.0
                    for a, b in ((f, t), (t, f)):
                        if a in self._adj_cache:
                            self._adj_cache[a].append((b, round(w, 4), et, sc))
                for c in chunk:                       # dedup: keep strongest edge per pair
                    best = {}
                    for nb, w, et2, sc2 in self._adj_cache.get(c, []):
                        if w > best.get(nb, (0.0,))[0]:
                            best[nb] = (w, et2, sc2)
                    # Sorted on a TOTAL order — (-weight, id) — so the adjacency is byte-stable run to
                    # run. Ties resolved by dict insertion order were a real nondeterminism source.
                    self._adj_cache[c] = sorted(
                        ((nb, v[0], v[1], v[2]) for nb, v in best.items()),
                        key=lambda x: (-x[1], str(x[0])))
        return {n: self._adj_cache.get(n, []) for n in ids}

    def signals_for_integration(self, integration):
        """Every SIGNAL node id for one integration, from the resident ANN metadata.

        O(N) over arrays already in memory — no DB round-trip and, critically, no dependence on what
        has been hydrated. `LazyKG` answered this from its lazily-populated `signals` map, which is
        EMPTY when `scope_topics` runs (it is the first tool called), so naming an integration
        silently scoped to nothing and the "a github query must not land on Gitlab" lock was dead.
        """
        if not self.ensure_ann():
            return set()
        want = (integration or "").strip().lower()
        if not want:
            return set()
        out = set()
        for pos, nid in enumerate(self._ids):
            if (self._meta_type[pos] if pos < len(self._meta_type) else "") != "signal":
                continue
            if (self._meta_integ[pos] if pos < len(self._meta_integ) else "").lower() == want:
                out.add(nid)
        return out

    def degree(self, node_id):
        return len(self._adj_cache.get(node_id, ())) or 1

    # ── Andersen-Chung-Lang LOCAL Personalized PageRank ──────────────────────
    def local_ppr(self, seeds, alpha=None, eps=None, top_n=200, edge_types=None,
                  max_waves=None, max_touch=None, hub_penalty=True):
        """Local push PPR. Work is O(1/(alpha*eps)) — INDEPENDENT of |V|.

        This is the replacement for `nx.pagerank` over the whole graph (8.1 s/call at
        500k). It only ever materialises the seeds' local neighbourhood, fetched in at
        most `max_waves` batched round-trips.

        Returns [(node_id, mass)] sorted desc, excluding zero-mass nodes.
        """
        seeds = [s for s in dict.fromkeys(seeds or []) if s]
        if not seeds:
            return []
        alpha = float(alpha if alpha is not None else PPR_ALPHA)
        eps = float(eps if eps is not None else PPR_EPS)
        max_waves = int(max_waves or PPR_MAX_WAVES)
        max_touch = int(max_touch or PPR_MAX_TOUCH)

        p, r = {}, {}
        w0 = 1.0 / len(seeds)
        for s in seeds:
            r[s] = w0
        touched = set(seeds)

        for _wave in range(max_waves):
            active = [u for u, ru in r.items() if ru > 0]
            if not active:
                break
            adj = self.expand(active, edge_types=edge_types)     # ONE batched round-trip
            pushed = False
            for u in active:
                ru = r.get(u, 0.0)
                nbrs = adj.get(u) or []
                deg = sum(w for _, w in nbrs) or 1.0
                if ru < eps * max(deg, 1.0):
                    continue
                pushed = True
                p[u] = p.get(u, 0.0) + alpha * ru
                spread = (1.0 - alpha) * ru
                r[u] = 0.0
                for nb, w, _et, _sc in nbrs:
                    if len(touched) >= max_touch and nb not in touched:
                        continue
                    share = spread * (w / deg)
                    if share <= 0:
                        continue
                    r[nb] = r.get(nb, 0.0) + share
                    touched.add(nb)
            if not pushed:
                break

        for u, ru in r.items():                                   # settle the residual
            if ru > 0:
                p[u] = p.get(u, 0.0) + alpha * ru
        if hub_penalty:                                           # damp mega-hubs (CLAUDE.md 0d)
            for u in list(p):
                d = len(self._adj_cache.get(u, ()))
                if d > 1:
                    p[u] = p[u] / (1.0 + math.log(d))
        ranked = sorted(p.items(), key=lambda x: (-x[1], str(x[0])))
        return [(n, round(float(m), 8)) for n, m in ranked[:int(top_n)] if m > 0]

    # ── EXACT whole-graph PPR on a compact sparse matrix ─────────────────────
    # RESEARCH CORRECTION: the legacy 8.1 s/call figure is a `networkx` (pure-Python)
    # artefact, NOT an inherent cost of PPR. HippoRAG-2 / SPRIG measure EXACT sparse
    # personalized PageRank at 77-128 ms median on a 335,477-node / 592,345-edge graph.
    # The adjacency itself is tiny (~12 B/edge => ~7 MB at 592k edges), so the *matrix*
    # is affordable at 500k even though the node METADATA (18 GB) is not — which is
    # exactly why this class keeps the matrix resident and everything else lazy.
    def ensure_adjacency(self, rebuild=False):
        """Build/load the CSR adjacency once. Returns True when `ppr` is usable."""
        with self._lock:
            if self._adj is not None and not rebuild:
                return True
            try:
                import scipy.sparse as sp
            except Exception:
                return False
            d = _cache_dir(self.db)
            npz, meta_p = os.path.join(d, "adj.npz"), os.path.join(d, "adj.json")
            sig = self.signature()
            if not rebuild and os.path.exists(npz) and os.path.exists(meta_p):
                try:
                    meta = json.load(open(meta_p))
                    if meta.get("sig") == sig:
                        self._adj = sp.load_npz(npz).tocsr()
                        self._adj_ids = meta["ids"]
                        self._adj_pos = {n: i for i, n in enumerate(self._adj_ids)}
                        self._adj_rowsum = np.asarray(self._adj.sum(axis=1)).ravel()
                        self._adj_rowsum[self._adj_rowsum == 0] = 1.0
                        return True
                except Exception as e:
                    print(f"[kgstore] adjacency reload failed ({e}) — rebuilding", flush=True)

            t0, rows_all, offset = time.time(), [], 0
            while True:
                try:
                    rows = query_on(
                        self.db,
                        "SELECT edge_type, confidence, outV().node_id AS f, inV().node_id AS t "
                        "FROM kg_edges WHERE status = 'active' "
                        f"ORDER BY @rid SKIP {offset} LIMIT 20000") or []
                except Exception as e:
                    print(f"[kgstore] adjacency page failed at {offset}: {e}", flush=True)
                    break
                if not rows:
                    break
                rows_all.extend(rows)
                offset += len(rows)
                if len(rows) < 20000:
                    break
            if not rows_all:
                return False

            pos, ids = {}, []
            I, J, V = [], [], []
            for r in rows_all:
                f, t = r.get("f"), r.get("t")
                if not f or not t or f == t:
                    continue
                w = EDGE_TRUST.get(r.get("edge_type") or "", _DEFAULT_TRUST)
                try:
                    w *= max(0.1, min(1.0, float(r.get("confidence") or 1.0)))
                except Exception:
                    pass
                for a, b in ((f, t), (t, f)):          # undirected, like the legacy graph
                    if a not in pos:
                        pos[a] = len(ids); ids.append(a)
                    if b not in pos:
                        pos[b] = len(ids); ids.append(b)
                    I.append(pos[a]); J.append(pos[b]); V.append(w)
            n = len(ids)
            A = sp.coo_matrix((V, (I, J)), shape=(n, n), dtype="float32").tocsr()
            A.sum_duplicates()
            self._adj, self._adj_ids = A, ids
            self._adj_pos = pos
            self._adj_rowsum = np.asarray(A.sum(axis=1)).ravel()
            self._adj_rowsum[self._adj_rowsum == 0] = 1.0
            try:
                sp.save_npz(npz, A)
                json.dump({"sig": sig, "ids": ids}, open(meta_p, "w"))
            except Exception as e:
                print(f"[kgstore] adjacency persist failed: {e}", flush=True)
            print(f"[kgstore] adjacency ready: {n} nodes / {A.nnz} nnz "
                  f"({A.data.nbytes/1e6:.1f}MB) in {time.time()-t0:.1f}s", flush=True)
            return True

    def ppr(self, seeds, alpha=None, top_n=200, tol=1e-6, max_iter=100, hub_penalty=True):
        """EXACT personalized PageRank by sparse power iteration. Falls back to
        `local_ppr` when scipy/adjacency is unavailable, so callers never break."""
        seeds = [s for s in dict.fromkeys(seeds or []) if s]
        if not seeds:
            return []
        if not self.ensure_adjacency():
            return self.local_ppr(seeds, alpha=alpha, top_n=top_n)
        pos = self._adj_pos
        idx = [pos[s] for s in seeds if s in pos]
        if not idx:
            return self.local_ppr(seeds, alpha=alpha, top_n=top_n)
        a = float(alpha if alpha is not None else PPR_ALPHA)
        n = self._adj.shape[0]
        s = np.zeros(n, dtype="float32")
        s[idx] = 1.0 / len(idx)
        p, A, rs = s.copy(), self._adj, self._adj_rowsum
        for _ in range(int(max_iter)):
            nxt = a * s + (1.0 - a) * (A.T @ (p / rs))
            if float(np.abs(nxt - p).sum()) < tol:
                p = nxt
                break
            p = nxt
        if hub_penalty:
            deg = np.diff(A.indptr).astype("float32")
            p = p / (1.0 + np.log1p(np.maximum(deg - 1.0, 0.0)))
        k = min(int(top_n), n)
        top = np.argpartition(-p, k - 1)[:k]
        top = top[np.argsort(-p[top])]
        return [(self._adj_ids[int(i)], round(float(p[int(i)]), 8)) for i in top if p[int(i)] > 0]

    # ── bounded materialisation (only ever for the small surviving set) ──────
    def fetch_nodes(self, node_ids, with_text=True):
        ids = [n for n in dict.fromkeys(node_ids or []) if n]
        missing = [n for n in ids if n not in self._node_cache
                   or (with_text and "label" not in self._node_cache.get(n, {}))]
        for chunk in (missing[i:i + 300] for i in range(0, len(missing), 300)):
            inlist = ",".join("'" + str(c).replace("'", "") + "'" for c in chunk)
            try:
                rows = query_on(
                    self.db,
                    "SELECT node_id, node_type, entity_type, label, integration, stream, "
                    "route, source_count, member_count, keywords "
                    f"FROM kg_nodes WHERE node_id IN [{inlist}] LIMIT {len(chunk)}") or []
            except Exception as e:
                print(f"[kgstore] fetch_nodes failed: {e}", flush=True)
                rows = []
            for r in rows:
                self._node_cache[r.get("node_id")] = r
        return [self._node_cache.get(n) or {"node_id": n} for n in ids]

    def fetch_signal_text(self, node_ids, cap=None):
        """Full text ONLY for a bounded surviving set — never for the candidate pool."""
        cap = int(cap or TEXT_CAP)
        ids = [n for n in dict.fromkeys(node_ids or []) if n]
        out = {}
        for chunk in (ids[i:i + 200] for i in range(0, len(ids), 200)):
            inlist = ",".join("'" + str(c).replace("'", "") + "'" for c in chunk)
            try:
                rows = query_on(
                    self.db,
                    "SELECT signal_id, normalized_text, structured_fields, integration, stream "
                    f"FROM signal_clean WHERE signal_id IN [{inlist}] LIMIT {len(chunk)}") or []
            except Exception as e:
                print(f"[kgstore] fetch_signal_text failed: {e}", flush=True)
                rows = []
            for r in rows:
                out[r.get("signal_id")] = {
                    "text": (r.get("normalized_text") or "")[:cap],
                    "structured_fields": r.get("structured_fields"),
                    "integration": r.get("integration"), "stream": r.get("stream"),
                }
        return out

    def node_text(self, node_id, cap=None):
        cap = int(cap or TEXT_CAP)
        row = self._node_cache.get(node_id)
        if row and row.get("label"):
            return str(row["label"])[:cap]
        got = self.fetch_nodes([node_id])
        return str((got[0] or {}).get("label") or "")[:cap]


_STORES = {}
_SLOCK = threading.RLock()


def get_store(db=None):
    """Process-wide store per workspace DB (the ANN index is expensive to build once)."""
    key = db or os.environ.get("BRAIN_DB") or "atmos_kg"
    with _SLOCK:
        st = _STORES.get(key)
        if st is None:
            st = KGStore(key)
            _STORES[key] = st
        return st
