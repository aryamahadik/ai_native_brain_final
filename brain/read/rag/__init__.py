"""Atmos RAG — intent-routed, coverage-saturating, temporally-framed retrieval.

    from brain.read import rag
    c = rag.Corpus.from_text("doc", long_text).index()
    print(rag.ask(c, "in what order did the migrations happen?")["answer"])

Built against two measured failure classes (CLAUDE.md §0bm):
  · retrieval failures a ranker cannot fix — enumerate / order / standing / summarize
  · answering failures where the evidence was already present — update / contradict

NOTE ON NAMES — a module and a package-level function must never share a name.
`__init__` exports `analyze` and `ask` as FUNCTIONS. If a submodule were also called
`analyze.py`, binding the function over it would poison every route to the module: not just
`from brain.read.rag import analyze`, but even `import brain.read.rag.analyze as A`, because
that form also resolves the final attribute off the package. It fails as an AttributeError deep
inside unrelated code, which is a miserable way to learn it. So the query-planning module is
`planner.py` (a better name for it anyway) and the strategy module is exported as
`rag.strategies`, leaving `rag.analyze` and `rag.ask` free to be the callable API.
"""
from . import answer, engine, frame, ledger, planner, rerank   # noqa: F401
from . import retrieve as strategies           # noqa: F401
from .planner import EXHAUSTIVE, INTENTS, analyze   # noqa: F401
from .corpus import Corpus, Unit               # noqa: F401
from .engine import ask                        # noqa: F401

__all__ = ["Corpus", "Unit", "analyze", "ask", "engine", "frame", "planner",
           "strategies", "answer", "ledger", "rerank", "INTENTS", "EXHAUSTIVE"]
