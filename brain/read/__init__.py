"""Read path — the Investigator (§6–§10 of the build spec).

Query → grounded, cited root-cause answer by REASONING over the knowledge graph
(atmos_kg), never by reading all the data. This package is PURE READ: nothing here
mutates the graph. Causality is derived at query time (P2), never stored.

Stages (RJR — Recall → Jury → Reason):
  R0 router · R1 decompose · R2/R3 scope+anchor · R4 PPR recall · R5 Node-Jury
  (ML score + LLM judge) · R6 frontier · R7 PCST bound · R8 hypothesize · R9 debate
  · R10 synthesize · R11 NLI gate.

Runs in SYSTEM python3 (torch + EmbeddingGemma + DeBERTa + bge-reranker) — same as
the write path. LLM calls go to Mistral over HTTP (temp=0, fixed seed → consistent).
"""
