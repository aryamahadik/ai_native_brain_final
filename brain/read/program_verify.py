"""program_verify.py — the deterministic FIREWALL + default program (Phase 2, P4).

A TraversalProgram is an LLM artifact. Before a single hop runs, validate every part of it
against the grounded schema-card MENU and DROP / REWRITE anything that names a node-type,
edge family, integration, or field path the graph does not have. This is the hallucination
spine: a clause physically cannot select a node through an edge that doesn't exist or a field
that isn't there — and it's checkable BEFORE execution, deterministically.

  verify(program, menu) -> (verified_program, report)
  default_program(menu, query) -> a safe deterministic program (firewall fallback + the
                                  no-LLM path): top umbrella + top entity hubs + a Stripe-$
                                  field clause + per-priority-integration seeds. A SUPERSET
                                  of nothing risky — the gates still decide survivors.

Pure code, no LLM, never raises.
"""

_DEAD_EDGES = {"REFERENCES", "SIMILAR_TO", "TEMPORAL_NEAR"}


def _live_edge_families(menu):
    return set((menu or {}).get("edge_families", {}) or {})


def _integrations(menu):
    return set((menu or {}).get("integration_streams", {}) or {})


def _field_paths(menu, integration, stream):
    fc = (menu or {}).get("field_catalog", {}) or {}
    if integration and stream:
        return set(fc.get(f"{integration}·{stream}", []))
    # any field under that integration (union across its streams)
    out = set()
    for key, flds in fc.items():
        if not integration or key.startswith(f"{integration}·"):
            out |= set(flds)
    return out


def _verify_via(via, live_edges):
    """Drop tokens whose edge family is dead; keep SEED / live edges / REL_*. Returns the
    rewritten via string (REFERENCES→SHARED_ENTITY) or '' if nothing survives."""
    kept = []
    for tok in str(via or "").split("|"):
        t = tok.strip()
        if not t or t.upper() == "SEED":
            if t:
                kept.append("SEED")
            continue
        fam = t.split("->", 1)[0].split("*")[0].strip().lstrip("<").lstrip("-")
        famU = fam.upper()
        if famU in _DEAD_EDGES:
            # rewrite the only sensible substitute; SIMILAR_TO/TEMPORAL_NEAR have none → drop
            if famU == "REFERENCES" and "->" in t:
                kept.append("SHARED_ENTITY*{1}")
            continue
        if famU in live_edges or famU.startswith("REL_") or famU.startswith("HAS_TOPIC"):
            kept.append(t)
        # unknown family → drop the token (don't let it select through a non-edge)
    return "|".join(dict.fromkeys(kept))   # dedupe, preserve order


def verify(program, menu):
    """Validate + sanitize a program against the menu. Returns (program, report)."""
    report = {"dropped_clauses": [], "rewrote_via": [], "dropped_fields": [],
              "dropped_integrations": [], "used_default": False}
    if not isinstance(program, dict):
        return default_program(menu), {**report, "used_default": True, "reason": "not a dict"}

    live = _live_edge_families(menu)
    integs = _integrations(menu)
    entry = program.get("entry") if isinstance(program.get("entry"), dict) else {}

    clean_clauses = []
    for cl in (program.get("clauses") or []):
        if not isinstance(cl, dict):
            continue
        cid = cl.get("id") or cl.get("via") or "?"
        # integration filter must be real (case-insensitive → canonical menu spelling)
        integ = cl.get("integration")
        if integ:
            match = next((i for i in integs if i.lower() == integ.strip().lower()), None)
            if match:
                integ = match
            else:
                report["dropped_integrations"].append(integ)
                integ = None
        cl["integration"] = integ
        # via: drop dead edges
        via = _verify_via(cl.get("via"), live)
        if via != (cl.get("via") or "") and cl.get("via"):
            report["rewrote_via"].append({cid: {"from": cl.get("via"), "to": via}})
        cl["via"] = via
        # where: field paths must exist in the catalog for the (integration, stream)
        if cl.get("where"):
            allowed = _field_paths(menu, integ, cl.get("stream"))
            kept_where = []
            for p in cl["where"]:
                fld = (p or {}).get("field")
                if fld and (fld in allowed or not allowed):  # if catalog empty, don't over-drop
                    kept_where.append(p)
                else:
                    report["dropped_fields"].append({cid: fld})
            cl["where"] = kept_where
        # drop a clause that can't select anything: (a) nothing at all, or (b) via is only
        # SEED but its integration was dropped (a seed with no source to seed from is inert).
        via_now = cl.get("via") or ""
        only_seed = bool(via_now) and all(
            t.strip().upper() == "SEED" for t in via_now.split("|") if t.strip())
        if (not via_now and not cl.get("where") and not integ) or (only_seed and not integ):
            report["dropped_clauses"].append(cid)
            continue
        clean_clauses.append(cl)

    program["clauses"] = clean_clauses
    program.setdefault("entry", entry)

    # fallback: nothing executable survived → the safe default (never worse than today).
    has_entry = bool(entry.get("umbrella") or entry.get("entity_pivots") or entry.get("topics"))
    if not clean_clauses and not has_entry:
        return default_program(menu), {**report, "used_default": True,
                                       "reason": "no executable clause survived"}
    return program, report


def _priority_integrations(menu, limit=8):
    """Top integrations by signal volume from the menu (a stable, deterministic order)."""
    streams = (menu or {}).get("integration_streams", {}) or {}
    totals = {ix: sum((s or {}).values()) for ix, s in streams.items()}
    return [ix for ix, _ in sorted(totals.items(), key=lambda kv: -kv[1])][:limit]


def default_program(menu, query=""):
    """The deterministic safe program — used when the LLM is unavailable OR the firewall
    rejects everything. Top umbrella + top entity hubs + a Stripe field clause + priority
    seeds. A superset gathered through REAL edges/fields only."""
    umb = (menu or {}).get("umbrellas") or []
    hubs = (menu or {}).get("hubs") or []
    pivots = [h["label"] for h in hubs[:4] if h.get("label")]
    entry = {
        "umbrella": (umb[0]["label"] if umb else None),
        "topics": [],
        "entity_pivots": pivots,
        "rationale": "default program (no LLM plan): top umbrella + top entity hubs",
    }
    clauses = []
    if pivots:
        clauses.append({"id": "D_pivot", "lens": "any",
                        "via": "|".join(f"MENTIONS->{p}" for p in pivots), "k": 200})
    # Stripe revenue/version field clause (the G3 win) — only if Stripe is connected + the
    # fields exist in the catalog (the verifier will re-check).
    fc = (menu or {}).get("field_catalog", {}) or {}
    if "stripe·charges" in fc:
        clauses.append({"id": "D_stripe", "lens": "telemetry", "via": "SEED",
                        "integration": "stripe", "stream": "charges",
                        "where": [{"field": "metadata.checkout_version", "op": "exists"}], "k": 80})
    # priority-integration seeds (coverage backstop)
    for ix in _priority_integrations(menu, limit=6):
        clauses.append({"id": f"D_seed_{ix}", "lens": "any", "via": "SEED",
                        "integration": ix, "k": 30})
    return {"intent": "incident", "entry": entry, "clauses": clauses,
            "recall_lenses": ["topic", "entity", "text", "integration"], "_source": "default"}
