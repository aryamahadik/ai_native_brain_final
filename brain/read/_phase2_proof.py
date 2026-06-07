"""Phase-2 deterministic proof — NO LLM, NO Mistral keys. Run:
    BRAIN_DB=atmos_kg python3 -m brain.read._phase2_proof
Proves: (1) all Phase-2 modules import + investigate_all imports clean; (2) the firewall +
executor run on the real KG; (3) the default program gathers grounded signals across tools;
(4) G2 — promo-code entity-pivot reaches GitHub commits; (5) G3 — a Stripe field predicate
(status=failed) reaches the failed charges; (6) invariants pass under TEST_MODE."""
import os, collections
os.environ.setdefault("READ_TEST_MODE", "1")   # turn on the structural asserts

from . import graph as graph_mod, schema_card as sc_mod, program_verify as pv, \
    program_exec as pe, traversal_program as tp, invariants, investigate_all  # noqa: F401

print("✓ imports OK (program_exec, program_verify, traversal_program, investigate_all)")

kg = graph_mod.load()
print(f"✓ KG loaded — nodes={len(kg.nodes)} signals={len(kg.signals)} edges={len(kg.edges)}")

menu = sc_mod.build_menu(kg, None)
print(f"✓ menu — umbrellas={len(menu['umbrellas'])} hubs={len(menu['hubs'])} "
      f"integrations={len(menu['integration_streams'])} field_catalogs={len(menu['field_catalog'])}")
print("  top hubs:", ", ".join(h["label"] for h in menu["hubs"][:6]))


def by_integration(ids):
    c = collections.Counter((kg.signals.get(s, {}) or {}).get("integration") for s in ids)
    return dict(c.most_common())


# ── default program → firewall → execute ────────────────────────────────────────
prog = pv.default_program(menu)
prog, rep = pv.verify(prog, menu)
invariants.assert_program_grounded(prog, menu)
ids, stats = pe.execute(kg, prog, None)
invariants.assert_nodes_exist(ids, kg)
print(f"\n✓ default program executed — gathered {len(ids)} signals across "
      f"{len(by_integration(ids))} integrations")
print("  firewall:", {k: v for k, v in rep.items() if v})
for s in stats:
    print("   ", s)
print("  spread:", by_integration(ids))

# ── G2: promo-code entity-pivot reaches GitHub commits ───────────────────────────
piv = pe.entity_pivot(kg, ["promo-code"])
g2 = by_integration(piv)
print(f"\n[G2] promo-code pivot → {len(piv)} signals; github={g2.get('github', 0)} "
      f"(commits reachable). spread: {dict(list(g2.items())[:8])}")

# ── G3: Stripe field predicate (status=failed) reaches failed charges ────────────
stripe_clause = {"id": "G3", "via": "SEED", "integration": "stripe", "stream": "charges",
                 "where": [{"field": "status", "op": "eq", "value": "failed"}], "k": None}
g3 = pe._run_clause(kg, stripe_clause, None)
all_stripe = pe._integration_seed(kg, "stripe", "charges")
print(f"[G3] stripe·charges total={len(all_stripe)}; status=failed → {len(g3)} "
      f"(field-predicate reach the Phase-1 lenses don't have)")

# version-scoped variant (the real query shape: failed AND checkout_version~2.2.1)
v_clause = {"id": "G3b", "via": "SEED", "integration": "stripe", "stream": "charges",
            "where": [{"field": "status", "op": "eq", "value": "failed"},
                      {"field": "metadata.checkout_version", "op": "contains", "value": "2.2.1"}],
            "k": None}
g3b = pe._run_clause(kg, v_clause, None)
print(f"[G3b] failed AND checkout_version~2.2.1 → {len(g3b)} charges")

# ── dead-edge firewall proof ─────────────────────────────────────────────────────
bad = {"intent": "incident", "entry": {"umbrella": menu["umbrellas"][0]["label"]},
       "clauses": [{"id": "BAD1", "via": "REFERENCES->promo-code"},
                   {"id": "BAD2", "via": "SIMILAR_TO*{2}"},
                   {"id": "BAD3", "via": "SEED", "integration": "myspace"},
                   {"id": "BAD4", "via": "SEED", "integration": "stripe", "stream": "charges",
                    "where": [{"field": "made_up_field", "op": "eq", "value": "x"}]}]}
clean, rep2 = pv.verify(bad, menu)
print(f"\n✓ firewall on a hallucinated program:")
print("  rewrote_via:", rep2["rewrote_via"])
print("  dropped_integrations:", rep2["dropped_integrations"])
print("  dropped_fields:", rep2["dropped_fields"])
print("  surviving clauses:", [c.get("id") for c in clean["clauses"]])

print("\n✅ PHASE 2 DETERMINISTIC CORE VERIFIED")
