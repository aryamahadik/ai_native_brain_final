#!/usr/bin/env python3
"""Surgically remove ruff-F401 unused imports, honouring an explicit KEEP list.

WHY NOT `ruff --fix`: 49 of the 93 F401s in this repo are intentional barrel
re-exports in `__init__.py` (48 in livechat alone). Auto-fixing them deletes the
package's public surface and breaks `from livechat import X`. Several more are
side-effect or anti-shadowing imports that are load-bearing precisely BECAUSE the
name is never read.

So: skip every `__init__.py`, skip an explicit KEEP list, and edit only the exact
(file, name) pairs that were individually verified dead.

  python3 tools/prune_unused_imports.py            # dry run
  python3 tools/prune_unused_imports.py --apply
"""
from __future__ import annotations

import ast
import re
import subprocess
import sys

# (file, imported-name) pairs that are LIVE despite reading as unused. Each has a reason.
KEEP = {
    ("brain/read/rag/engine.py", "_ledger"):
        "anti-shadowing: binds the SUBMODULE name so __init__'s function cannot poison "
        "`import brain.read.rag.ledger`. The comment above it is the spec.",
    ("tools/verify_initiative_from_docs.py", "fd"):
        "import-as-assertion inside a gate: importing it IS the check.",
    ("tools/verify_lc_agent.py", "agentloop"):
        "import-as-assertion inside gate_tool_scope.",
    ("webtool/__init__.py", "cancel"):
        "package re-export consumed as webtool.cancel.",
}


def ruff_f401() -> list[tuple[str, int, str]]:
    out = subprocess.run(
        [".venv/bin/ruff", "check", "--isolated", "--select", "F401",
         "--exclude", ".venv", "--exclude", "node_modules", "--exclude", "frontend",
         "--output-format", "concise", "."],
        capture_output=True, text=True).stdout
    hits = []
    for line in out.splitlines():
        # ruff prefixes a FIXABLE finding with "[*]" — omitting it from the pattern silently
        # matched only the non-fixable subset (49 of 94) and made the tool look like a no-op.
        m = re.match(r"^(.+?):(\d+):\d+: F401 (?:\[\*\] )?`([^`]+)` imported but unused", line)
        if m:
            hits.append((m.group(1), int(m.group(2)), m.group(3)))
    return hits


def _asnames(path: str, lineno: int) -> set[str]:
    """Every local name bound by the import statement at `lineno`."""
    try:
        tree = ast.parse(open(path, encoding="utf-8").read())
    except (OSError, SyntaxError):
        return set()
    node = next((n for n in ast.walk(tree)
                 if isinstance(n, (ast.Import, ast.ImportFrom)) and n.lineno == lineno), None)
    if node is None:
        return set()
    return {a.asname or a.name.split(".")[-1] for a in node.names}


def drop_name(path: str, lineno: int, dotted: str) -> bool:
    """Remove one imported NAME from the import statement at `lineno`. True if changed."""
    src = open(path, encoding="utf-8").read()
    lines = src.splitlines(keepends=True)
    try:
        tree = ast.parse(src)
    except SyntaxError:
        return False
    node = next((n for n in ast.walk(tree)
                 if isinstance(n, (ast.Import, ast.ImportFrom)) and n.lineno == lineno), None)
    if node is None:
        return False
    # Match the alias on EITHER spelling. `from auth import store as auth_store` is
    # reported by ruff as "auth.store" (source name) while the bound name is
    # "auth_store" — comparing only the bound name silently skipped 5 of these.
    leaf = dotted.split(".")[-1]
    def _is_target(a: ast.alias) -> bool:
        return leaf in {a.asname, a.name, a.name.split(".")[-1]}
    keep = [a for a in node.names if not _is_target(a)]
    if len(keep) == len(node.names):
        return False
    start, end = node.lineno - 1, (node.end_lineno or node.lineno)
    if not keep:
        new = ""                                        # whole statement goes
    elif isinstance(node, ast.Import):
        new = "import " + ", ".join(a.name + (f" as {a.asname}" if a.asname else "")
                                    for a in keep) + "\n"
    else:
        mod = "." * node.level + (node.module or "")
        names = ", ".join(a.name + (f" as {a.asname}" if a.asname else "") for a in keep)
        new = f"from {mod} import {names}\n"
    if new:
        new = re.match(r"\s*", lines[start]).group(0) + new.lstrip()
    open(path, "w", encoding="utf-8").write("".join(lines[:start]) + new + "".join(lines[end:]))
    return True


def main(argv: list[str]) -> int:
    apply = "--apply" in argv
    hits = ruff_f401()
    todo, skipped = [], []
    for path, line, dotted in hits:
        rel = path.lstrip("./")
        leaf = dotted.split(".")[-1]
        # Match KEEP on EVERY spelling of the symbol. ruff reports the SOURCE path
        # (".ledger", "initiatives.from_docs") while a KEEP entry may name the ASNAME
        # ("_ledger", "fd"). Keying on one spelling silently failed to protect two
        # load-bearing imports — verified, not assumed.
        spellings = {dotted, leaf, *_asnames(rel, line)}
        hit = next((k for k in ((rel, s) for s in spellings) if k in KEEP), None)
        if rel.endswith("__init__.py"):
            skipped.append((rel, dotted, "barrel re-export (package public surface)"))
        elif hit:
            skipped.append((rel, dotted, KEEP[hit]))
        else:
            todo.append((rel, line, dotted))
    print(f"F401 total {len(hits)} | remove {len(todo)} | KEEP {len(skipped)}")
    for r, d, why in skipped[:8]:
        print(f"  KEEP  {r}: {d}  — {why[:70]}")
    if len(skipped) > 8:
        print(f"  KEEP  … and {len(skipped)-8} more barrel re-exports")
    if not apply:
        for r, l, d in todo:
            print(f"  would remove  {r}:{l}  {d}")
        return 0
    # apply bottom-up per file so earlier line numbers stay valid
    n = 0
    for rel in sorted({t[0] for t in todo}):
        for _, line, dotted in sorted([t for t in todo if t[0] == rel], key=lambda t: -t[1]):
            if drop_name(rel, line, dotted):
                n += 1
    print(f"removed {n} unused imports")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
