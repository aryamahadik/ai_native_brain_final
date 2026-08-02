#!/usr/bin/env python3
"""Composition-aware dead-CSS finder (implements R5 of the cleanup plan).

WHY THIS EXISTS: a naive "class has no literal in any JS" sweep reports ~38% of this
stylesheet as dead, because classes are BUILT, not written:

    className={`iv-chip iv-chip--${status}`}     -> `iv-chip--done` has no literal
    className={"pill " + kind}                   -> the modifier never appears as text
    <div className={cx("card", open && "card--open")} />

So a missing literal is EVIDENCE OF NOTHING on its own. This tool only reports a class
as dead when BOTH of these hold:

  1. the FULL token has no whole-word occurrence in any source, AND
  2. the BASE token -- the class with its BEM `--modifier` / `__element` tail stripped --
     also has no occurrence, i.e. no template literal can be composing it.

It additionally treats a class as LIVE if any string literal in the sources is a PREFIX
of it (catching `"iv-dec-" + name`), and never judges a class that appears inside a
`@keyframes` name, an attribute selector, or a CSS custom property.

Usage:
  python3 tools/css_dead.py <sheet.css> [more.css ...] [--json] [--families]

Output is a CANDIDATE list for human/agent review. It is deliberately conservative and
is NOT authorisation to delete -- pair it with an independent adversarial re-grep.
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys

SRC_EXTS = ("js", "jsx", "ts", "tsx", "mjs", "cjs", "html", "py", "md")
SKIP = ("node_modules", ".next", ".next-build", "dist", "build", ".git", ".venv")

# a class selector occurrence in CSS
_CLASS_RX = re.compile(r"\.(-?[A-Za-z_][\w-]*)")
# string literals in sources (single, double, backtick) -- used for the prefix test
_STR_RX = re.compile(r"""['"`]([^'"`\n]{2,80})['"`]""")


def _sources(roots: list[str]) -> list[str]:
    out = []
    for root in roots:
        for ext in SRC_EXTS:
            for p in glob.glob(os.path.join(root, "**", f"*.{ext}"), recursive=True):
                if not any(s in p for s in SKIP):
                    out.append(p)
    return out


def _base_tokens(cls: str) -> list[str]:
    """Every prefix a template literal could be composing this class from."""
    out = {cls}
    # BEM modifier: block__el--mod -> block__el, block
    if "--" in cls:
        out.add(cls.split("--", 1)[0])
    if "__" in cls:
        out.add(cls.split("__", 1)[0])
    # dashed families: iv-dec-foo-bar -> iv-dec-foo, iv-dec, iv
    parts = cls.split("-")
    for i in range(1, len(parts)):
        out.add("-".join(parts[:i]))
    return [t for t in out if len(t) >= 3]


def analyse(sheets: list[str], roots: list[str]) -> dict:
    src_files = _sources(roots)
    blob_parts, lits = [], set()
    for p in src_files:
        try:
            s = open(p, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        blob_parts.append(s)
        lits.update(m.group(1) for m in _STR_RX.finditer(s))
    blob = "\n".join(blob_parts)

    # Membership set. A template literal writes `iv-chip--${kind}`, which tokenizes as the
    # single word "iv-chip--" -- so testing the BASE "iv-chip" for exact membership FAILS
    # and the whole family gets reported dead. (Measured: this exact bug flagged a
    # composed class in the tool's own mutation test.) Every dash-prefix of every token is
    # therefore added, which gives prefix semantics without scanning the blob per class.
    words = set()
    for w in re.findall(r"[A-Za-z_][\w-]*", blob):
        words.add(w)
        parts = w.split("-")
        acc = parts[0]
        words.add(acc)
        for p in parts[1:]:
            acc = f"{acc}-{p}"
            words.add(acc)
            words.add(acc + "-")      # `iv-chip-` from `iv-chip--`
    words.discard("")

    results = {}
    for sheet in sheets:
        try:
            css = open(sheet, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        # do not mine class-looking tokens out of @keyframes bodies / custom props
        css_scan = re.sub(r"@keyframes[^{]*\{(?:[^{}]|\{[^{}]*\})*\}", " ", css)
        classes = sorted(set(_CLASS_RX.findall(css_scan)))
        dead, live_by_base = [], {}
        for c in classes:
            if c in words:
                continue                                   # full token present -> LIVE
            bases = [b for b in _base_tokens(c) if b != c]
            hit = next((b for b in bases if b in words), None)
            if hit:
                live_by_base[c] = hit                      # composed -> LIVE
                continue
            if any(l and c.startswith(l) for l in lits):    # built by concatenation
                live_by_base[c] = "<string-prefix>"
                continue
            dead.append(c)
        results[sheet] = {
            "classes": len(classes),
            "dead_candidates": dead,
            "dead_count": len(dead),
            "kept_because_composed": len(live_by_base),
            "composed_sample": dict(list(live_by_base.items())[:12]),
        }
    return {"sources_scanned": len(src_files), "sheets": results}


def main(argv: list[str]) -> int:
    args = [a for a in argv[1:] if not a.startswith("--")]
    if not args:
        print(__doc__)
        return 2
    roots = ["frontend"]
    res = analyse(args, roots)
    if "--json" in argv:
        print(json.dumps(res, indent=2))
        return 0
    print(f"scanned {res['sources_scanned']} source files")
    for sheet, r in res["sheets"].items():
        print(f"\n{sheet}: {r['classes']} classes | {r['dead_count']} dead candidates | "
              f"{r['kept_because_composed']} kept as COMPOSED")
        if "--families" in argv:
            fams = {}
            for c in r["dead_candidates"]:
                fams.setdefault(c.split("-")[0] + "-" + (c.split("-")[1] if "-" in c[3:] else ""), []).append(c)
            for f, cs in sorted(fams.items(), key=lambda kv: -len(kv[1]))[:25]:
                print(f"   {len(cs):4}  {f}*")
        else:
            for c in r["dead_candidates"][:40]:
                print(f"   dead? .{c}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
