#!/usr/bin/env python3
"""Remove CSS rule blocks whose selectors are ALL provably-dead classes.

Deliberately conservative:
  * a rule is removed only when EVERY selector in its (possibly comma-separated) list is
    a class selector belonging to the dead set -- a mixed rule is reported and LEFT ALONE
  * element/attribute/:root/*/@font-face rules are never touched
  * @media / @supports / @container wrappers are recursed into, and an empty wrapper is
    removed afterwards
  * @keyframes are removed only when the animation NAME is unused in what survives

  python3 tools/css_strip.py <sheet.css> --dead-prefix iv-vh --dead-prefix iv-fz [--apply]

Without --apply it is a dry run and prints what WOULD go. Always dry-run first.
"""
from __future__ import annotations

import re
import sys


def split_blocks(css: str) -> list[tuple[str, str, str]]:
    """Yield (prelude, body, raw) for each top-level `prelude { body }`, plus ('', '', raw)
    for the stray text between blocks so nothing is silently dropped."""
    out, i, n, last = [], 0, len(css), 0
    while i < n:
        if css[i] == "{":
            prelude_start = last
            depth, j = 1, i + 1
            while j < n and depth:
                if css[j] == "{":
                    depth += 1
                elif css[j] == "}":
                    depth -= 1
                j += 1
            prelude = css[prelude_start:i]
            body = css[i + 1:j - 1]
            out.append((prelude, body, css[prelude_start:j]))
            i = last = j
        else:
            i += 1
    if last < n:
        out.append(("", "", css[last:]))
    return out


_CLASS_ONLY = re.compile(r"^[\s>+~]*((?:\.[-\w]+|:[-\w()]+|\[[^\]]*\]|\s|>|\+|~)+)$")


def selector_classes(sel: str) -> list[str] | None:
    """Classes in ONE selector, or None if it targets anything that is not a class
    (an element, *, :root, an id) -- those are never safe to judge by class name."""
    s = sel.strip()
    if not s or s.startswith("@"):
        return None
    stripped = re.sub(r"::?[-\w]+(\([^)]*\))?", " ", s)      # drop pseudo
    stripped = re.sub(r"\[[^\]]*\]", " ", stripped)          # drop attribute
    if re.search(r"(^|[\s>+~,])[a-zA-Z*#]", stripped):
        return None                                          # element / id / universal
    return re.findall(r"\.([-\w]+)", s)


EXACT = False


def is_dead(cls: str, prefixes: list[str]) -> bool:
    if EXACT:
        # Exact mode: the caller has already proven THESE class names have zero
        # occurrence anywhere. A prefix would over-reach onto a live sibling
        # (stripping "gseg" must not take "gseg-live"), so match only equality.
        return cls in prefixes
    return any(cls == p or cls.startswith(p + "-") or cls.startswith(p + "_")
               or cls.startswith(p + "--") for p in prefixes)


def process(css: str, prefixes: list[str]) -> tuple[str, list[str], list[str]]:
    removed, mixed = [], []

    def walk(text: str) -> str:
        kept = []
        for prelude, body, raw in split_blocks(text):
            if not prelude and not body:
                kept.append(raw)
                continue
            p = prelude.strip()
            if p.startswith("@media") or p.startswith("@supports") or p.startswith("@container"):
                inner = walk(body)
                if inner.strip():
                    kept.append(prelude + "{" + inner + "}")
                else:
                    removed.append(p + " (emptied)")
                continue
            if p.startswith("@"):
                kept.append(raw)
                continue
            sels = [s for s in p.split(",") if s.strip()]
            verdicts = [selector_classes(s) for s in sels]
            if any(v is None for v in verdicts):
                kept.append(raw)
                continue
            # A SELECTOR is dead when it mentions ANY dead class: `.iv-vh-x.is-new` is a
            # compound that requires .iv-vh-x, and `.iv-a .iv-b` requires both — if either
            # is never applied to an element the rule can never match. So "contains a dead
            # class" is the right per-selector test, not "every class is dead".
            sel_dead = [bool(v) and any(is_dead(c, prefixes) for c in v) for v in verdicts]
            all_dead = all(sel_dead)
            any_dead = any(sel_dead)
            if all_dead:
                removed.append(p.replace("\n", " ")[:110])
            elif any_dead:
                mixed.append(p.replace("\n", " ")[:110])
                kept.append(raw)
            else:
                kept.append(raw)
        return "".join(kept)

    out = walk(css)
    # drop @keyframes whose name no longer appears in what survives
    def kf(m):
        name = m.group(1)
        if re.search(r"animation[^;]*\b" + re.escape(name) + r"\b", out):
            return m.group(0)
        removed.append(f"@keyframes {name}")
        return ""
    out = re.sub(r"@keyframes\s+([-\w]+)\s*\{(?:[^{}]|\{[^{}]*\})*\}", kf, out)
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out, removed, mixed


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    global EXACT
    sheet = argv[1]
    EXACT = "--exact" in argv
    prefixes = [argv[i + 1] for i, a in enumerate(argv) if a == "--dead-prefix"]
    for i, a in enumerate(argv):
        if a == "--dead-file":                     # one class name per line
            prefixes += [l.strip() for l in open(argv[i + 1]) if l.strip()]
    if not prefixes:
        print("need at least one --dead-prefix")
        return 2
    css = open(sheet, encoding="utf-8").read()
    out, removed, mixed = process(css, prefixes)
    before, after = css.count("\n") + 1, out.count("\n") + 1
    print(f"{sheet}: {before} -> {after} lines  ({before - after} removed)")
    print(f"  rule blocks removed : {len(removed)}")
    print(f"  MIXED rules LEFT    : {len(mixed)}  (a dead class shares a rule with a live one)")
    for m in mixed[:15]:
        print(f"     kept: {m}")
    if "--apply" in argv:
        open(sheet, "w", encoding="utf-8").write(out)
        print("  APPLIED")
    else:
        print("  dry run — pass --apply to write")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
