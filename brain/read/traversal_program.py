"""traversal_program.py — P3 compile: the LLM PLANS the path (Phase 2).

Mistral-Small reads the grounded schema-card MENU + the query and compiles ONE typed
TraversalProgram (entry umbrella / topics / entity_pivots + typed clauses). It emits LABELS
and edge/field NAMES only — never a node_id — so program_exec does all node selection
deterministically (no hallucination in selection). The program is then VERIFIED by the
firewall (program_verify); if the LLM is unavailable or its plan is rejected, a deterministic
default_program runs instead. temp=0 + fixed seed → reproducible. Read-only.

  compile_program(kg, query, menu, sub_questions=None) -> (verified_program, report)
"""
from .. import config
from . import llm, program_verify

_SYSTEM = (
    "You are a graph TRAVERSAL PLANNER for a knowledge graph of 18 SaaS tools. You DO NOT "
    "answer the question — you decide WHERE to look. Output ONE JSON object: a typed traversal "
    "program the executor runs deterministically. RULES: use ONLY the umbrellas, entity labels, "
    "integrations, edge families, and field paths from the MENU; never invent one; NEVER output "
    "a node id. Reach broad — pick the best umbrella + the entity pivots that glue tools "
    "together, and add field clauses to read structured values (e.g. Stripe charge status / "
    "amount / checkout_version). REFERENCES, SIMILAR_TO and TEMPORAL_NEAR edges do NOT exist — "
    "never use them."
)

_SCHEMA_HINT = """Output JSON shape (labels only, never ids):
{"intent":"incident|impact|change|lookup",
 "entry":{"umbrella":"<menu umbrella label>","topics":[],"entity_pivots":["<menu hub label>", ...],"rationale":"..."},
 "clauses":[
   {"id":"C1","lens":"any|change|error|telemetry|voice|docs",
    "via":"MENTIONS-><entity label> | SHARED_ENTITY*{2} | HAS_TOPIC-><topic label> | SEED",
    "integration":"<one of the 18, or omit>","stream":"<stream, or omit>",
    "where":[{"field":"<field path from the catalog>","op":"eq|ne|contains|gt|lt|exists|in","value":"..."}],
    "k":80}
 ]}"""


def _menu_brief(menu):
    umb = "\n  ".join(
        f"{u.get('label')} (members={u.get('member_count')}, "
        f"spread={dict(list((u.get('integration_spread') or {}).items())[:5])})"
        for u in (menu.get("umbrellas") or [])[:9])
    hubs = ", ".join(f"{h.get('label')}({h.get('entity_type')})"
                     for h in (menu.get("hubs") or [])[:12] if h.get("label"))
    edges = ", ".join((menu.get("edge_families") or {}).keys())
    integs = ", ".join((menu.get("integration_streams") or {}).keys())
    fc = menu.get("field_catalog", {}) or {}
    fc_lines = [f"  {key}: {fc[key][:8]}" for key in sorted(fc)]
    return (f"UMBRELLAS:\n  {umb}\n\nENTITY HUBS: {hubs}\n\n"
            f"EDGE FAMILIES (live): {edges}\n(NOT available: REFERENCES, SIMILAR_TO, TEMPORAL_NEAR)\n\n"
            f"INTEGRATIONS: {integs}\n\nFIELD CATALOG (integration·stream → fields):\n"
            + "\n".join(fc_lines[:80]))


def compile_program(kg, query, menu, sub_questions=None):
    """Compile (LLM) → verify (firewall) → program. Falls back to default_program when the
    LLM is unavailable or its plan is rejected. Returns (verified_program, report)."""
    raw = None
    if llm.have_keys():
        user = (f"QUESTION: {query}\n"
                + (f"SUB-QUESTIONS: {sub_questions}\n" if sub_questions else "")
                + "\nMENU:\n" + _menu_brief(menu) + "\n\n" + _SCHEMA_HINT
                + "\n\nReturn ONLY the JSON program.")
        raw = llm.complete_safe(user, model=config.TRAVERSAL_PROGRAM_MODEL, system=_SYSTEM,
                                json_mode=True, max_tokens=config.TRAVERSAL_PROGRAM_MAX_TOKENS,
                                default=None)
    if not isinstance(raw, dict):
        return program_verify.default_program(menu, query), {"source": "default", "reason": "no LLM program"}
    prog, vreport = program_verify.verify(raw, menu)
    return prog, {"source": "llm", **vreport}
