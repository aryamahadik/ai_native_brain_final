#!/usr/bin/env python3
"""Frontend module-resolution checker — THE gate that actually protects the frontend.

`npx tsc --noEmit` passes clean and KEEPS passing after you delete a `.js` module
(checkJs:false + ~300 of the frontend sources are .js). This walks every import
specifier and resolves it against the filesystem the way the bundler would, so a
deleted module is a hard failure here in 0.2s instead of a runtime 500 in prod.

Usage:  python3 tools/js_imports.py frontend [--json]
Exit 1 if any relative/alias specifier fails to resolve.
"""
from __future__ import annotations

import json
import os
import re
import sys

EXTS = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs")
RESOLVE_EXTS = ("", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json", ".css", ".mdx")
INDEXES = tuple(f"/index{e}" for e in (".js", ".jsx", ".ts", ".tsx", ".mjs"))
SKIP_DIRS = {"node_modules", ".next", ".next-build", "dist", "build", ".git", "out", "coverage", "__pycache__"}

# from 'x' / import 'x' / require('x') / import('x') / export ... from 'x'
_SPEC = re.compile(
    r"""(?:
          \bfrom\s*['"]([^'"]+)['"]
        | \bimport\s*['"]([^'"]+)['"]
        | \brequire\s*\(\s*['"]([^'"]+)['"]\s*\)
        | \bimport\s*\(\s*['"]([^'"]+)['"]\s*\)
        )""",
    re.X,
)
# strip line + block comments so a commented-out import is not counted
_COMMENT = re.compile(r"//[^\n]*|/\*.*?\*/", re.S)


def sources(root: str) -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")]
        for fn in filenames:
            if fn.endswith(EXTS):
                out.append(os.path.join(dirpath, fn))
    return sorted(out)


def resolve(spec: str, from_file: str, root: str) -> str | None:
    """Return the resolved path, or None if it cannot be resolved."""
    if spec.startswith("@/"):
        base = os.path.join(root, spec[2:])
    elif spec.startswith("."):
        base = os.path.normpath(os.path.join(os.path.dirname(from_file), spec))
    else:
        return "<external>"  # bare package specifier — not our problem
    for e in RESOLVE_EXTS:
        cand = base + e
        if os.path.isfile(cand):
            return cand
    for idx in INDEXES:
        cand = base + idx
        if os.path.isfile(cand):
            return cand
    # a directory with a package.json main is legal too
    if os.path.isdir(base) and os.path.isfile(os.path.join(base, "package.json")):
        return base
    return None


def main(argv: list[str]) -> int:
    root = argv[1] if len(argv) > 1 else "frontend"
    as_json = "--json" in argv
    root = os.path.abspath(root)

    files = sources(root)
    imported: set[str] = set()
    unresolved: list[tuple[str, str]] = []

    for f in files:
        try:
            src = open(f, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        src = _COMMENT.sub(" ", src)
        for m in _SPEC.finditer(src):
            spec = next(g for g in m.groups() if g)
            if spec.startswith("data:") or spec.startswith("http"):
                continue
            r = resolve(spec, f, root)
            if r is None:
                unresolved.append((os.path.relpath(f, root), spec))
            elif r != "<external>":
                imported.add(os.path.abspath(r))

    # orphans: source files nothing imports and that are not framework entry points
    def is_entry(rel: str) -> bool:
        base = os.path.basename(rel)
        if base in ("page.js", "page.jsx", "page.tsx", "page.ts", "layout.js", "layout.jsx",
                    "layout.tsx", "route.js", "route.ts", "error.js", "error.jsx", "error.tsx",
                    "global-error.js", "global-error.jsx", "global-error.tsx", "loading.js",
                    "not-found.js", "not-found.jsx", "not-found.tsx", "template.js",
                    "middleware.ts", "middleware.js", "instrumentation.ts"):
            return True
        if base.startswith("next.config") or base.startswith("tailwind.config"):
            return True
        if base.startswith("postcss.config") or base.startswith("eslint.config"):
            return True
        return False

    orphans = sorted(
        os.path.relpath(f, root)
        for f in files
        if os.path.abspath(f) not in imported and not is_entry(os.path.relpath(f, root))
    )

    result = {
        "root": os.path.relpath(root, os.getcwd()),
        "files": len(files),
        "unresolved": [{"file": f, "spec": s} for f, s in unresolved],
        "unresolved_count": len(unresolved),
        "orphans": orphans,
        "orphan_count": len(orphans),
    }
    if as_json:
        print(json.dumps(result, indent=2))
    else:
        print(f"js_imports: {len(files)} sources, {len(unresolved)} unresolved, {len(orphans)} orphans")
        for f, s in unresolved:
            print(f"  UNRESOLVED  {f}  ->  {s}")
        if orphans and "--orphans" in argv:
            for o in orphans:
                print(f"  orphan      {o}")
    return 1 if unresolved else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
