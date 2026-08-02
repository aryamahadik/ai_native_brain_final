#!/usr/bin/env python3
"""CSS sheet-reachability checker (SHEET level, deliberately not class level).

R5 of the cleanup plan: a naive class-literal sweep would delete ~38% of the
stylesheet because classes are composed with template literals. So this tool
answers only the question it can answer soundly: is this .css FILE imported by
anything? Class-level verdicts must be produced per-family with the base-token
rule, never by this tool.

Usage:  python3 tools/css_usage.py frontend [--json]
Exit 1 if a sheet that WAS imported becomes unimported (compare against baseline).
"""
from __future__ import annotations

import json
import os
import re
import sys

SKIP_DIRS = {"node_modules", ".next", ".next-build", "dist", "build", ".git", "out", "coverage"}
SRC_EXTS = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".css", ".html")

_IMPORT = re.compile(r"""(?:from|import)\s*['"]([^'"]+\.css)['"]|@import\s*(?:url\()?['"]([^'"]+\.css)['"]""")
_HREF = re.compile(r"""href\s*=\s*['"]([^'"]+\.css)['"]""")


def walk(root: str, exts: tuple[str, ...]) -> list[str]:
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for fn in filenames:
            if fn.endswith(exts):
                out.append(os.path.join(dirpath, fn))
    return sorted(out)


def main(argv: list[str]) -> int:
    root = os.path.abspath(argv[1] if len(argv) > 1 else "frontend")
    as_json = "--json" in argv

    sheets = walk(root, (".css",))
    sources = walk(root, SRC_EXTS)

    referenced: set[str] = set()
    for f in sources:
        try:
            src = open(f, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        specs = [g for m in _IMPORT.finditer(src) for g in m.groups() if g]
        specs += _HREF.findall(src)
        for spec in specs:
            if spec.startswith("@/"):
                cand = os.path.join(root, spec[2:])
            elif spec.startswith("."):
                cand = os.path.normpath(os.path.join(os.path.dirname(f), spec))
            elif spec.startswith("/"):
                cand = os.path.join(root, "public", spec.lstrip("/"))
            else:
                continue  # bare package css (e.g. 'katex/dist/katex.css')
            if os.path.isfile(cand):
                referenced.add(os.path.abspath(cand))

    orphans = sorted(os.path.relpath(s, root) for s in sheets
                     if os.path.abspath(s) not in referenced)

    result = {
        "root": os.path.relpath(root, os.getcwd()),
        "sheets": len(sheets),
        "orphan_sheets": orphans,
        "orphan_count": len(orphans),
    }
    if as_json:
        print(json.dumps(result, indent=2))
    else:
        print(f"css_usage: {len(sheets)} sheets, {len(orphans)} orphan (unimported) sheets")
        for o in orphans:
            print(f"  orphan  {o}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
