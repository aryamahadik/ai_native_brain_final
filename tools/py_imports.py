#!/usr/bin/env python3
"""Static python import-resolution checker.

Walks every repo `.py` file, extracts every `import X` / `from X import Y`, and
asserts each first-party module still resolves on disk. Unlike `importall.py`
this executes NOTHING, so it is safe and instant — it catches a deleted module
that only a lazily-imported code path references.

Usage:  python3 tools/py_imports.py . [--json]
Exit 1 if any first-party module fails to resolve.
"""
from __future__ import annotations

import ast
import json
import os
import sys

SKIP_DIRS = {
    ".venv", "venv", "node_modules", ".git", "__pycache__", ".next", ".next-build",
    "dist", "build", "site-packages", ".mypy_cache", ".ruff_cache", "kg_backups",
    "atmos-react", ".ppocr-venv",
}


def sources(root: str) -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for fn in filenames:
            if fn.endswith(".py"):
                out.append(os.path.join(dirpath, fn))
    return sorted(out)


def first_party_roots(root: str) -> set[str]:
    """Top-level names that belong to this repo (packages and bare modules)."""
    roots = set()
    for entry in os.listdir(root):
        p = os.path.join(root, entry)
        if entry in SKIP_DIRS or entry.startswith("."):
            continue
        if os.path.isdir(p) and os.path.isfile(os.path.join(p, "__init__.py")):
            roots.add(entry)
        elif os.path.isfile(p) and entry.endswith(".py"):
            roots.add(entry[:-3])
    return roots


def module_exists(dotted: str, root: str) -> bool:
    parts = dotted.split(".")
    base = os.path.join(root, *parts)
    return (
        os.path.isfile(base + ".py")
        or os.path.isfile(os.path.join(base, "__init__.py"))
        or os.path.isdir(base)  # namespace package
    )


_BOUND_CACHE: dict[str, set[str]] = {}


def package_bound_names(dotted_pkg: str, root: str) -> set[str] | None:
    """Names bound at module scope in a package's __init__.py.

    R10 TRAP THIS EXISTS FOR: `from . import facts` binds a NAME, not a module
    path. Checking only that the package directory survives makes the checker
    report CLEAN on a tree where `memory/facts.py` has been deleted — measured.
    So for `from <pkg> import a, b`, each name must resolve to a real submodule
    OR be bound in the package's own __init__.py.

    Returns None when the target is not a package with an __init__.py (in which
    case the caller must not draw a conclusion).
    """
    if dotted_pkg in _BOUND_CACHE:
        return _BOUND_CACHE[dotted_pkg] or None
    init = os.path.join(root, *dotted_pkg.split(".") , "__init__.py")
    if not os.path.isfile(init):
        _BOUND_CACHE[dotted_pkg] = set()
        return None
    bound: set[str] = set()
    try:
        tree = ast.parse(open(init, encoding="utf-8", errors="ignore").read(), filename=init)
    except SyntaxError:
        _BOUND_CACHE[dotted_pkg] = set()
        return None
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            bound.add(node.name)
        elif isinstance(node, ast.ImportFrom):
            # SELF-SATISFACTION GUARD (R10): `from . import facts` inside the package's
            # OWN __init__.py is the statement we are trying to validate — counting the
            # name it binds makes the checker report CLEAN on a tree where facts.py was
            # deleted. Measured: it did exactly that. A bare `from . import X` therefore
            # binds nothing here; `from .sub import name` still legitimately does.
            if node.level and node.module is None:
                continue
            for a in node.names:
                if a.name == "*":
                    bound.add("*")  # star-import: cannot reason, treat as permissive
                bound.add(a.asname or a.name.split(".")[0])
        elif isinstance(node, ast.Import):
            for a in node.names:
                bound.add(a.asname or a.name.split(".")[0])
        elif isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name):
                    bound.add(t.id)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            bound.add(node.target.id)
    _BOUND_CACHE[dotted_pkg] = bound
    return bound


def check_from_names(node: ast.ImportFrom, dotted_pkg: str, root: str,
                     filepath: str, missing: list[dict], kind: str) -> None:
    """For `from <pkg> import a, b`: each name must be a submodule or bound in __init__."""
    bound = package_bound_names(dotted_pkg, root)
    if bound is None or "*" in bound:
        return  # not a package we can reason about, or a star-import
    for a in node.names:
        if a.name == "*":
            continue
        if module_exists(f"{dotted_pkg}.{a.name}", root):
            continue
        if a.name in bound:
            continue
        missing.append({
            "file": os.path.relpath(filepath, root),
            "module": f"{dotted_pkg}.{a.name}",
            "kind": f"{kind}-name",
        })


def resolve_relative(node: ast.ImportFrom, filepath: str, root: str) -> str | None:
    """Turn a `from . import x` / `from ..y import z` into a dotted repo path."""
    pkg_dir = os.path.dirname(os.path.abspath(filepath))
    for _ in range(node.level - 1):
        pkg_dir = os.path.dirname(pkg_dir)
    rel = os.path.relpath(pkg_dir, os.path.abspath(root))
    if rel == ".":
        prefix = ""
    else:
        prefix = rel.replace(os.sep, ".")
    if node.module:
        return f"{prefix}.{node.module}" if prefix else node.module
    return prefix or None


def main(argv: list[str]) -> int:
    root = os.path.abspath(argv[1] if len(argv) > 1 else ".")
    as_json = "--json" in argv
    fp_roots = first_party_roots(root)
    files = sources(root)

    stmts = 0
    missing: list[dict] = []

    for f in files:
        try:
            tree = ast.parse(open(f, encoding="utf-8", errors="ignore").read(), filename=f)
        except SyntaxError as e:
            missing.append({"file": os.path.relpath(f, root), "module": "<SYNTAX ERROR>", "detail": str(e)})
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for a in node.names:
                    stmts += 1
                    top = a.name.split(".")[0]
                    if top in fp_roots and not module_exists(a.name, root):
                        missing.append({"file": os.path.relpath(f, root), "module": a.name, "kind": "import"})
            elif isinstance(node, ast.ImportFrom):
                stmts += 1
                if node.level:
                    dotted = resolve_relative(node, f, root)
                    if not dotted:
                        continue
                    if not module_exists(dotted, root):
                        missing.append({"file": os.path.relpath(f, root), "module": dotted, "kind": "relative"})
                    else:
                        # `from . import facts` / `from .pkg import mod` — the NAMES matter.
                        check_from_names(node, dotted, root, f, missing, "relative")
                elif node.module:
                    top = node.module.split(".")[0]
                    if top in fp_roots:
                        if not module_exists(node.module, root):
                            missing.append({"file": os.path.relpath(f, root), "module": node.module, "kind": "from"})
                        else:
                            check_from_names(node, node.module, root, f, missing, "from")

    result = {
        "files": len(files),
        "statements": stmts,
        "first_party_roots": sorted(fp_roots),
        "missing": missing,
        "missing_count": len(missing),
    }
    if as_json:
        print(json.dumps(result, indent=2))
    else:
        print(f"py_imports: {len(files)} files, {stmts} import statements, {len(missing)} unresolved first-party")
        for m in missing:
            print(f"  MISSING  {m['file']}  ->  {m['module']}")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
