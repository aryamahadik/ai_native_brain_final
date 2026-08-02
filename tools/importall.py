#!/usr/bin/env python3
"""Import every repo python module and report ok/fail.

This is the strongest python-side oracle: it executes module-level code, so a
deleted symbol that a live module imports at module scope fails HERE and nowhere
else. Known-fail modules (missing heavy optional deps in this interpreter) are
listed explicitly so the count is a gate, not a guess.

Usage:  PYTHONPATH=. python3 tools/importall.py [--json] [--verbose]
Exit 1 only if a module fails for a reason that is NOT a known missing dependency.
"""
from __future__ import annotations

import importlib
import json
import os
import sys
import traceback
import warnings

warnings.filterwarnings("ignore")

SKIP_DIRS = {
    ".venv", "venv", "node_modules", ".git", "__pycache__", ".next", ".next-build",
    "dist", "build", "site-packages", ".mypy_cache", ".ruff_cache", "kg_backups",
    "atmos-react", ".ppocr-venv", "frontend", "admin-portal", "vernais_website",
    "website", "cleanup",
    # TRAP (documented in DEAD_CODE_CLEANUP_PLAN §4): system python3.12 ships
    # site-packages/tests/__init__.py which SHADOWS this repo's tests/ (it has no
    # __init__.py). `python3 -m tests.X` ALWAYS fails. The gate runs them the
    # supported way instead: `PYTHONPATH=. python3 tests/X.py`.
    "tests",
}

# Optional/heavy third-party deps that are legitimately absent from one or both
# interpreters. A module failing ONLY because of these is not a regression.
OPTIONAL_DEPS = {
    "gliner2", "hnswlib", "hdbscan", "bs4", "sklearn", "torch", "sentence_transformers",
    "transformers", "datasketch", "networkx", "umap", "leidenalg", "igraph", "pycrdt",
    "selenium_driverless", "livekit", "univer", "markitdown", "kreuzberg", "paddleocr",
    "pdfminer", "openpyxl", "pptx", "mammoth", "pypdf", "bm25s", "Stemmer", "PIL",
    "matrix_client", "nio", "argon2", "jwt", "itsdangerous", "multipart", "numpy",
    "scipy", "pandas",
}


def modules(root: str) -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        rel = os.path.relpath(dirpath, root)
        for fn in sorted(filenames):
            if not fn.endswith(".py") or fn == "setup.py":
                continue
            stem = fn[:-3]
            if rel == ".":
                dotted = stem
            else:
                pkg = rel.replace(os.sep, ".")
                dotted = pkg if stem == "__init__" else f"{pkg}.{stem}"
            out.append(dotted)
    return sorted(set(out))


def missing_dep(exc: BaseException) -> str | None:
    if isinstance(exc, ModuleNotFoundError) and exc.name:
        top = exc.name.split(".")[0]
        if top in OPTIONAL_DEPS:
            return top
    for line in traceback.format_exception(type(exc), exc, exc.__traceback__):
        for dep in OPTIONAL_DEPS:
            if f"No module named '{dep}" in line:
                return dep
    return None


def main(argv: list[str]) -> int:
    root = os.path.abspath(".")
    if root not in sys.path:
        sys.path.insert(0, root)
    as_json = "--json" in argv
    verbose = "--verbose" in argv

    ok, skipped, scripts, failed = [], [], [], []
    for m in modules(root):
        try:
            importlib.import_module(m)
            ok.append(m)
        except SystemExit as e:
            # A `tools/verify_*.py`-style script runs its checks at module scope and
            # exits. Importing it therefore RAN it — that is a successful import of a
            # script, not a broken module. The gate runs these via `-m` where the exit
            # code is the actual signal.
            scripts.append({"module": m, "exit": e.code})
        except BaseException as e:  # noqa: BLE001
            dep = missing_dep(e)
            if dep:
                skipped.append({"module": m, "missing_dep": dep})
            else:
                failed.append({"module": m, "error": f"{type(e).__name__}: {e}"})

    result = {
        "attempted": len(ok) + len(skipped) + len(scripts) + len(failed),
        "ok": len(ok),
        "scripts": len(scripts),
        "skipped_optional_dep": len(skipped),
        "failed": failed,
        "failed_count": len(failed),
        "skipped": skipped if verbose else [s["module"] for s in skipped],
    }
    if as_json:
        print(json.dumps(result, indent=2))
    else:
        print(f"importall: {result['attempted']} attempted / {len(ok)} ok / "
              f"{len(scripts)} scripts / {len(skipped)} skipped(optional dep) / "
              f"{len(failed)} FAILED")
        for f in failed:
            print(f"  FAILED  {f['module']}: {f['error']}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
