"""LazyKG — a drop-in `graph.KG` replacement whose memory is O(touched), not O(corpus).

THE INSIGHT THAT MAKES THE REDESIGN POSSIBLE
--------------------------------------------
The expensive half of the read path is RETRIEVAL (scope/PPR/score sweep the whole
corpus). The REASONING half (jury, reduce, bound, investigate, debate, synthesize) only
ever touches a BOUNDED set — the few hundred candidates that survive scoring. Measured
against those seven modules, the entire `kg` surface they consume is just ten members:

    get · is_signal · neighbors · label · node_text · node_context · node_brief
    signal_timestamp · signals · g

So the battle-tested reasoning stages can be reused VERBATIM (CLAUDE.md's "wrap, don't
rewrite") if we hand them an object with that interface whose data is fetched lazily and
in bulk for exactly the nodes in play. That is this class.

  legacy  graph.KG.load()  -> 467 MB @ 13k signals, ~18 GB @ 500k   (measured/extrapolated)
  here    LazyKG           -> O(hydrated nodes); the resident cost is KGStore's ANN index
                              (~75 MB @ 24k) + a ~7 MB CSR adjacency, both shared/cached.

HOW IT STAYS CORRECT
  · `hydrate(ids)` bulk-loads metadata, signal rows and facts for a bounded id set in a
    handful of batched queries — call it once before handing ids to the jury.
  · A miss outside the hydrated set is still SERVED (single-node fetch), never a KeyError,
    so a stage that reaches for an unexpected neighbour degrades in latency, not in
    correctness.
  · `g` is an INDUCED networkx graph over hydrated nodes only. bound.py's PCST runs on the
    candidate subgraph (~10^2 nodes) — which is all it ever needed; it never wanted the
    full graph.
  · `signal_timestamp` reuses the legacy `_collect_scalars`/`_to_dt`/`_TS_PRIORITY` helpers
    from graph.py, so query-time timestamp derivation stays byte-identical (P2: derive,
    never store).
  · Text/label formatting delegates to the same `_clean`/`_clip` helpers, so juror-visible
    text is identical to the legacy path — determinism of the jury gate is preserved.
"""
import json

import numpy as np

from ... import config
from .. import graph as _g


class _LazyMap(dict):
    """A dict that resolves a miss through `loader(key)` instead of raising.

    Subclasses dict so every `x.get(k)`, `k in x`, `x[k]` and `.items()` in the legacy
    stages keeps working; hydrate() pre-populates it so the hot path never faults.
    """

    def __init__(self, loader):
        super().__init__()
        self._loader = loader

    def get(self, key, default=None):
        # BUGFIX (found while wiring brain/read/agentic/tools.py — kg.get()/node_type()/
        # is_signal() etc. all route through here for any not-yet-hydrated id, i.e. this path
        # is hit on every fresh scope/search/judge call): `if key in self` invokes the
        # overridden `__contains__` below, which itself calls `self.get(key)` on a genuine
        # miss — unconditional infinite recursion for ANY key not already cached. Use the
        # base dict's own containment check instead so `get()` never re-enters `__contains__`.
        if dict.__contains__(self, key):
            return dict.__getitem__(self, key)
        try:
            v = self._loader(key)
        except Exception:
            v = None
        if v is not None:
            self[key] = v
            return v
        return default

    def __getitem__(self, key):
        v = self.get(key)
        if v is None:
            raise KeyError(key)
        return v

    def __contains__(self, key):
        return dict.__contains__(self, key) or self.get(key) is not None


class LazyKG:
    """Bounded-memory KG facade over `agentic.kgstore.KGStore`."""

    def __init__(self, store, query_vec=None):
        self.store = store
        self.query_vec = query_vec
        self.nodes = _LazyMap(self._load_node)
        self.signals = _LazyMap(self._load_signal)
        self.facts = _LazyMap(self._load_facts)
        self.edges = []                  # populated by hydrate (index-addressed, legacy shape)
        self.adj = {}                    # node_id -> [(neighbor, edge_index)]
        self._g = None                   # induced networkx graph (built on demand)
        self._ts_cache = {}
        self._sig_by_int = None
        self._hydrated = set()
        self.stats = store.stats()
        self.comp_id = {}                # legacy field; PCST tolerates it empty

    # ── lazy single-node loaders (the miss path) ─────────────────────────────
    def _load_node(self, nid):
        rows = self.store.fetch_nodes([nid])
        r = rows[0] if rows else None
        return r if (r and r.get("node_type")) else None

    def _load_signal(self, sid):
        got = self.store.fetch_signal_text([sid])
        r = got.get(sid)
        if not r:
            return None
        return {"signal_id": sid, "normalized_text": r.get("text") or "",
                "embed_text": "", "integration": r.get("integration"),
                "stream": r.get("stream"),
                "structured_fields": self._parse_sf(r.get("structured_fields"))}

    def _load_facts(self, nid):
        try:
            from ...arcade import query_on
            rows = query_on(
                self.store.db,
                "SELECT node_id, predicate, value, evidence_span, confidence, check_passed "
                f"FROM kg_node_facts WHERE node_id = '{str(nid).replace(chr(39), '')}' LIMIT 40") or []
        except Exception:
            rows = []
        return rows or []

    @staticmethod
    def _parse_sf(raw):
        if isinstance(raw, dict):
            return raw
        if isinstance(raw, str) and raw.strip().startswith(("{", "[")):
            try:
                return json.loads(raw)
            except Exception:
                return {}
        return {}

    # ── bulk hydrate: the ONE call that makes the reasoning half cheap ───────
    def hydrate(self, node_ids, with_edges=True, with_facts=True):
        """Batch-load everything the reasoning stages will ask for, for a bounded id set."""
        ids = [n for n in dict.fromkeys(node_ids or []) if n and n not in self._hydrated]
        if not ids:
            return self
        for row in self.store.fetch_nodes(ids):
            nid = row.get("node_id")
            if nid and row.get("node_type"):
                self.nodes[nid] = row
        sig_ids = [n for n in ids if (self.nodes.get(n) or {}).get("node_type") == "signal"]
        if sig_ids:
            got = self.store.fetch_signal_text(sig_ids)
            for sid, r in got.items():
                self.signals[sid] = {
                    "signal_id": sid, "normalized_text": r.get("text") or "",
                    "embed_text": "", "integration": r.get("integration"),
                    "stream": r.get("stream"),
                    "structured_fields": self._parse_sf(r.get("structured_fields"))}
        if with_facts and ids:
            self._hydrate_facts(ids)
        if with_edges:
            adj = self.store.expand(ids)
            for src, nbrs in adj.items():
                slot = self.adj.setdefault(src, [])
                seen = {self.edges[i][1] for _, i in
                        [(a, b) for a, b in slot]} if slot else set()
                for nb, w, et, sc in nbrs:
                    if nb in seen:
                        continue
                    # The REAL edge_type and score, straight from the row. These used to be lost:
                    # `expand` collapsed the type to a trust weight and `_edge_type_for` guessed it
                    # back by nearest weight — which silently mapped SUBTOPIC_OF onto ENTITY_TOPIC
                    # (identical trust) and every REL_* onto MENTIONS, and dropped `score` entirely
                    # so every TOPIC_AFFINITY edge failed its cosine floor at 0.0.
                    self.edges.append({"edge_type": et or self._edge_type_for(w),
                                       "confidence": w, "score": sc, "from": src, "to": nb})
                    slot.append((nb, len(self.edges) - 1))
        self._hydrated.update(ids)
        self._g = None                      # invalidate induced graph
        self._sig_by_int = None
        return self

    def _hydrate_facts(self, ids):
        from ...arcade import query_on
        for chunk in (ids[i:i + 200] for i in range(0, len(ids), 200)):
            inlist = ",".join("'" + str(c).replace("'", "") + "'" for c in chunk)
            try:
                rows = query_on(
                    self.store.db,
                    "SELECT node_id, predicate, value, evidence_span, confidence, check_passed "
                    f"FROM kg_node_facts WHERE node_id IN [{inlist}] LIMIT 4000") or []
            except Exception:
                rows = []
            by = {}
            for r in rows:
                by.setdefault(r.get("node_id"), []).append(r)
            for c in chunk:
                self.facts[c] = by.get(c, [])

    @staticmethod
    def _edge_type_for(weight):
        """Best-effort inverse of the trust table (the exact type is only needed for
        display/trust ordering; the weight already carries the ranking signal)."""
        best, bt = "SHARED_ENTITY", 1e9
        from .kgstore import EDGE_TRUST
        for et, w in EDGE_TRUST.items():
            d = abs(w - float(weight or 0))
            if d < bt:
                best, bt = et, d
        return best

    # ── the ten-member interface the reasoning stages consume ────────────────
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
        if nid not in self.adj:
            self.hydrate([nid])
        out = []
        for nbr, eidx in self.adj.get(nid, []):
            e = self.edges[eidx]
            et = e.get("edge_type", "")
            if edge_types and not any(et == f or (f == "REL_" and et.startswith("REL_"))
                                      for f in edge_types):
                continue
            out.append((nbr, e))
        return out

    def label(self, nid):
        n = self.nodes.get(nid) or {}
        if n.get("node_type") == "signal":
            s = self.signals.get(nid) or {}
            txt = (s.get("normalized_text") or "").strip()
            if len(txt) < 8:
                txt = (s.get("embed_text") or "").strip()
            if len(txt) >= 8:
                return _g._clip(_g._clean(txt), 90)
        return _g._clean(n.get("label") or nid)

    def signals_for_integration(self, integration):
        """Delegates to the STORE, which answers from resident ANN metadata.

        This used to read `self.signals` — a lazily-populated map that is still EMPTY at the point
        `scope_topics` (the first tool called) asks the question, so every named integration resolved
        to the empty set and the named-integration scoping lock silently did nothing.
        """
        try:
            got = self.store.signals_for_integration(integration)
            if got:
                return got
        except Exception as e:                                # noqa: BLE001
            print(f"[lazykg] signals_for_integration fell back: {type(e).__name__}: {e}")
        if self._sig_by_int is None:                          # hydrated-only fallback
            self._sig_by_int = {}
            for sid, s in list(self.signals.items()):
                self._sig_by_int.setdefault((s.get("integration") or "").lower(), set()).add(sid)
        return self._sig_by_int.get((integration or "").lower(), set())

    def node_text(self, nid, max_chars=None):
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
            return _g._clip(head + (txt + (("  " + facts) if facts else "")).strip(), max_chars)
        if nt == "entity":
            facts = self._facts_phrase(nid)
            base = f"{n.get('entity_type','entity')}: {_g._clean(n.get('label',''))}"
            return _g._clip(base + (("  " + facts) if facts else ""), max_chars)
        kw = n.get("keywords") or []
        if isinstance(kw, str):
            try:
                kw = json.loads(kw)
            except Exception:
                kw = [kw]
        return _g._clip(f"{_g._clean(n.get('label',''))}. keywords: {', '.join(kw[:8])}", max_chars)

    def _facts_phrase(self, nid, limit=6):
        out = []
        for f in (self.facts.get(nid) or [])[:limit]:
            p = str(f.get("predicate", "")).replace("_", " ")
            v = f.get("value")
            if v not in (None, "", []):
                out.append(f"{p} {v}")
        return ("; ".join(out)) if out else ""

    def node_context(self, nid, max_neighbors=8):
        n = self.nodes.get(nid) or {}
        nbrs = sorted(self.neighbors(nid),
                      key=lambda x: -_g.edge_trust(x[1].get("edge_type", "")))
        return {
            "id": nid, "type": n.get("node_type"), "entity_type": n.get("entity_type"),
            "label": _g._clean(n.get("label", "")), "integration": n.get("integration"),
            "stream": n.get("stream"), "text": self.node_text(nid),
            "edges": [f"{e.get('edge_type','')} → {self.label(nb)}" for nb, e in nbrs[:max_neighbors]],
        }

    def node_brief(self, nid):
        n = self.nodes.get(nid) or {}
        nt = n.get("node_type")
        if nt == "signal":
            return {"id": nid, "type": "signal",
                    "label": _g._clip(_g._clean(n.get("label", "")), 90),
                    "integration": n.get("integration"), "stream": n.get("stream")}
        if nt == "entity":
            return {"id": nid, "type": "entity", "entity_type": n.get("entity_type"),
                    "label": _g._clean(n.get("label", ""))}
        return {"id": nid, "type": nt, "label": _g._clean(n.get("label", ""))}

    def structured_fields(self, signal_id):
        return (self.signals.get(signal_id) or {}).get("structured_fields") or {}

    def signal_join_health(self, sample=40):
        """Do this KG's signal nodes still join to the CURRENT `signal_clean` rows?

        `stage3_kg._signal_upsert_stmt` sets `node_id = signal_clean.signal_id`, so the two are
        SUPPOSED to be the same key. But re-running the dedup cascade mints fresh signal_id UUIDs
        (§1.4 semantic dedup is mildly non-deterministic), so a KG built before a later
        signal_clean rebuild is internally consistent yet joins to NOTHING in the current table.

        Measured on atmos_kg 2026-07-24: 0/200 signal node_ids present in signal_clean, and
        0/50 edge.source_signal_id values either — while 27/50 of those same ids DO resolve as
        kg_nodes. So the graph is fine; the text/structured_fields side is orphaned.

        Consequence: `signal_timestamp` returns None for every node, which silently blinds
        `timeline`, onset detection and temporal-necessity checks. That is a DATA-STATE problem
        (re-run the brain so stage3 rebuilds nodes from the current signal_clean), not a bug in
        the caller — so we detect it and SAY so rather than reporting 'no timestamps found',
        which reads as 'this data has no timestamps' and is a materially different claim.

        Returns {joined, sampled, healthy, note}.
        """
        ids = [n for n, r in list(self.nodes.items())
               if (r or {}).get("node_type") == "signal"][:int(sample)]
        if not ids:
            return {"joined": 0, "sampled": 0, "healthy": None,
                    "note": "no signal nodes hydrated yet"}
        got = self.store.fetch_signal_text(ids)
        joined = sum(1 for i in ids if got.get(i))
        healthy = joined > 0
        note = ("" if healthy else
                "the KG's signal nodes do not join to the current signal_clean rows — the graph "
                "was built from an earlier dedup generation, so record text falls back to the "
                "stored node label and per-record timestamps/structured_fields are UNAVAILABLE. "
                "Re-run the brain (stage3) to rebuild nodes against the current signal_clean.")
        return {"joined": joined, "sampled": len(ids), "healthy": healthy, "note": note}

    def signal_timestamp(self, signal_id):
        """Query-time timestamp derivation — reuses the legacy priority list + parsers
        verbatim so ordering/measure semantics are unchanged."""
        if signal_id in self._ts_cache:
            return self._ts_cache[signal_id]
        sf = self.structured_fields(signal_id)
        scalars = {}
        _g._collect_scalars(sf, scalars, depth=0, max_depth=2)
        dt = None
        for key in _g._TS_PRIORITY:
            if key in scalars:
                dt = _g._to_dt(scalars[key])
                if dt is not None:
                    break
        self._ts_cache[signal_id] = dt
        return dt

    # ── induced graph for PCST (bounded: hydrated nodes only) ────────────────
    @property
    def g(self):
        if self._g is None:
            import networkx as nx
            G = nx.Graph()
            for nid in self._hydrated:
                G.add_node(nid)
            for e in self.edges:
                f, t = e.get("from"), e.get("to")
                if f in self._hydrated and t in self._hydrated and f != t:
                    w = float(e.get("confidence") or 0.5)
                    if not G.has_edge(f, t) or G[f][t].get("weight", 0) < w:
                        G.add_edge(f, t, weight=w)
            self._g = G
        return self._g

    # ── vector ops: served by the ANN index, never a bulk DB fetch ───────────
    def cosine_to(self, qvec, nid):
        st = self.store
        if qvec is None or st._mat is None:
            return 0.0
        pos = st._pos.get(nid)
        if pos is None:
            return 0.0
        q = np.asarray(qvec, dtype="float32").reshape(-1)
        n = float(np.linalg.norm(q)) or 1.0
        return float(np.dot(np.asarray(st._mat[pos]), q / n))

    def topk_topics(self, qvec, k=5):
        return self.store.semantic(qvec, k=k, node_type=("topic", "umbrella"))

    # `restrict` is pushed INTO the index rather than applied after a global search — the old
    # "global top-3k then intersect" returned far fewer than k inside a scope, and often zero.
    def topk_entities(self, qvec, k=10, restrict=None):
        return self.store.semantic(qvec, k=k, node_type="entity", ids=restrict)[:k]

    def topk_signals(self, qvec, k=10, restrict=None):
        return self.store.semantic(qvec, k=k, node_type="signal", ids=restrict)[:k]
