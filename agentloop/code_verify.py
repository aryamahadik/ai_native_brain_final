"""Citation verifier for the code-analysis agent (the grounding gate's brain).

PURE + DETERMINISTIC — no model, no network, no embeddings. Given the agent's drafted answer + the
turn's `trace` (what the code tools actually did) + the active codebase root, it judges every
`path:line` / `path:line-range` the answer cites:

    VALID    — file exists + was read/searched this turn + (line in a read window, or line unknowable)
    SUSPECT  — file exists but never opened, or the line is outside what was actually read  → LOG only
    INVALID  — the file does NOT exist in the repo, the line is ≤0, or the line is past the file's end
               (a line in a file the agent itself read)                                     → BLOCK + re-nudge

The gate blocks ONLY on INVALID. SUSPECT never blocks (false-blocking a correct answer is worse than
passing a suspect one). The design is deliberately CONSERVATIVE — it only flags the clearest
hallucinations (a cited file that isn't there / a line past a read file's end), which is the failure
mode that actually makes a code agent look wrong. Bare paths (no line number) are NOT checked (too noisy,
low harm). See docs/CODE_AGENT_PLAN.md §2A.
"""
import os
import re

# a file path with an extension (1–5 alnum chars), ASCII only — conservative to avoid prose false-positives
_PATH = r"[A-Za-z0-9_.\-/]+\.[A-Za-z][A-Za-z0-9]{0,4}"
_RANGE_RX = re.compile(rf"({_PATH}):(\d+)\s*-\s*(\d+)")
_LINE_RX = re.compile(rf"({_PATH}):(\d+)")
# a citation is a package/module reference (not a repo file) if it's an import or an @scope
# Only `import …`/`@scope` precede a non-citeable module path. Do NOT include `from`/`require` — the English
# word "from" ("from server.py:5633 …") was making the gate EXCLUDE (and thus never verify) real citations.
_IMPORTish = re.compile(r"(?:^|[\s'\"(])(?:import|@)\s*$")


def _norm(p):
    return (p or "").replace("\\", "/").strip().lstrip("./")


def _digest_trace(trace, active_root):
    """From the (2- or 3-tuple) trace build: read windows per file, the touched set, and the root list
    (active root + any cloned roots). Tolerant of old 2-tuples (no 3rd metadata element)."""
    reads = {}                                   # normalized rel path -> list of (start, end, total)
    touched = set()                              # files read OR returned by a search this turn
    roots = [active_root] if active_root else []
    for entry in trace or []:
        if not (isinstance(entry, (tuple, list)) and entry and isinstance(entry[0], str)):
            continue
        kind = entry[0]
        meta = entry[2] if len(entry) >= 3 and isinstance(entry[2], dict) else {}
        if kind == "code_read" and meta.get("path"):
            p = _norm(meta["path"])
            reads.setdefault(p, []).append((meta.get("start"), meta.get("end"), meta.get("total")))
            touched.add(p)
        elif kind == "code_search":
            for f in (meta.get("files") or []):
                touched.add(_norm(f))
        elif kind == "code_clone" and meta.get("root"):
            if meta["root"] not in roots:
                roots.append(meta["root"])
    return reads, touched, roots


def _resolve_under_roots(file, roots):
    """Return the abs path if `file` (a repo-relative path) is a real, non-sensitive file under ANY root;
    else None. Uses realpath (symlink-safe), mirroring tools_code._resolve."""
    from . import tools_code as TC
    f = file.lstrip("/")
    for root in roots:
        try:
            rr = os.path.realpath(root)
            cand = os.path.realpath(os.path.join(root, f))
        except Exception:                        # noqa: BLE001
            continue
        if (cand == rr or cand.startswith(rr + os.sep)) and os.path.isfile(cand) and not TC._is_sensitive(cand):
            return cand
    return None


# a backticked code identifier (≥3 chars) the model names — used for the symbol-in-cited-file check
_IDENT_RX = re.compile(r"`([A-Za-z_$][\w$]{2,})`")
# words that look like identifiers but are prose/keywords — never flagged as a missing symbol
_COMMON = {"the", "and", "this", "that", "with", "from", "function", "class", "method", "file", "code",
           "true", "false", "null", "none", "return", "const", "let", "var", "import", "export", "async",
           "await", "string", "number", "object", "array", "value", "props", "state", "data", "type",
           "error", "result", "config", "default", "handler", "component", "module", "router", "route"}


def _file_text(abspath, cache):
    if abspath not in cache:
        try:
            with open(abspath, "r", encoding="utf-8", errors="ignore") as f:
                cache[abspath] = f.read()
        except Exception:                            # noqa: BLE001
            cache[abspath] = ""
    return cache[abspath]


def _is_excluded(answer, span_start):
    """True if the citation at `span_start` is actually an import / @scope / inside a URL (not a repo file)."""
    pre = answer[max(0, span_start - 12):span_start]
    if _IMPORTish.search(pre):
        return True
    # inside a URL: a '://' appears shortly before with no whitespace between
    win = answer[max(0, span_start - 40):span_start]
    if "://" in win and not re.search(r"\s", win.split("://")[-1]):
        return True
    return False


def verify_citations(answer_text, trace, active_root):
    """→ (all_ok: bool, broken: list[dict]). `broken` holds only INVALID citations (what the gate blocks
    on). Each broken item: {citation, kind('missing'|'line_oob'|'bad_line'), reason}. Never raises."""
    try:
        answer = answer_text or ""
        reads, touched, roots = _digest_trace(trace, active_root)
        seen, broken, suspect, valid = set(), [], [], []
        _fcache, _symseen = {}, set()

        def _symbol_check(abspath, span):
            """A backticked identifier the model names RIGHT NEXT TO a file citation must actually appear
            in that file — else the model attributed a symbol to the WRONG file (the 'router is in
            router.py' class of mistake). Tight adjacency (same line, ~45 chars) keeps false-positives low;
            'symbol anywhere in the file' is lenient (a call site counts), so a correct cite never trips."""
            if not abspath:
                return
            text = _file_text(abspath, _fcache)
            if not text:
                return
            win = answer[max(0, span - 45):span + 45]
            win = win.split("\n")[-1] if span - 45 < answer.rfind("\n", 0, span) else win  # don't cross a line
            for m in _IDENT_RX.finditer(win):
                sym = m.group(1)
                if sym.lower() in _COMMON or (sym, abspath) in _symseen:
                    continue
                _symseen.add((sym, abspath))
                if re.search(r"\b" + re.escape(sym) + r"\b", text) is None:
                    broken.append({"citation": f"`{sym}`", "kind": "symbol_not_in_file",
                                   "reason": f"`{sym}` does not appear in {os.path.basename(abspath)} — "
                                             "it's likely in a different file"})

        def _check(file, line, raw, span):
            key = (file, line)
            if key in seen:
                return
            seen.add(key)
            if _is_excluded(answer, span):
                return
            nf = _norm(file)
            base = os.path.basename(nf)
            has_slash = "/" in nf
            # existence: a real path under a root, OR a touched file matching by full path / basename
            abspath = _resolve_under_roots(nf, roots)
            touched_match = nf in touched or any(os.path.basename(t) == base for t in touched)
            exists = bool(abspath) or touched_match
            if line is not None and line <= 0:
                broken.append({"citation": raw, "kind": "bad_line", "reason": f"line {line} ≤ 0"})
                return
            if not exists:
                # only a path-WITH-a-slash that resolves nowhere is a confident hallucination;
                # a bare basename we can't confirm is SUSPECT (avoid false blocks)
                if has_slash:
                    broken.append({"citation": raw, "kind": "missing",
                                   "reason": f"no file {nf!r} exists in the repo and it was never read/searched"})
                else:
                    suspect.append(raw)
                return
            # exists — check any symbol the model names adjacent to this citation is actually in the file
            _symbol_check(abspath, span)
            # validate the line against any read window of this exact file
            windows = reads.get(nf) or next((reads[t] for t in reads if os.path.basename(t) == base), None)
            if line is not None and windows:
                total = next((w[2] for w in windows if w[2]), None)
                if total and line > total:
                    broken.append({"citation": raw, "kind": "line_oob",
                                   "reason": f"line {line} is past the end of {base} ({total} lines)"})
                    return
                in_window = any(w[0] and w[1] and w[0] <= line <= w[1] for w in windows)
                (valid if in_window else suspect).append(raw)
            else:
                (valid if (nf in touched or touched_match) else suspect).append(raw)

        for m in _RANGE_RX.finditer(answer):
            _check(m.group(1), int(m.group(2)), m.group(0), m.start())
        for m in _LINE_RX.finditer(answer):
            # skip if already consumed by a range match at the same position
            if any(r.start() <= m.start() < r.end() for r in _RANGE_RX.finditer(answer)):
                continue
            _check(m.group(1), int(m.group(2)), m.group(0), m.start())

        manifest = {"valid": valid, "suspect": suspect, "invalid": [b["citation"] for b in broken]}
        return (len(broken) == 0), broken, manifest
    except Exception as e:                        # noqa: BLE001 — a verifier crash must NEVER block an answer
        return True, [], {"error": f"{type(e).__name__}: {e}"}


def broken_nudge(broken):
    """The ONE bounded re-nudge text listing the INVALID citations to fix."""
    lines = ["Your draft answer cites code that does NOT match what the tools returned:"]
    for b in broken[:8]:
        lines.append(f"  • {b['citation']} — {b['reason']}")
    lines.append("Cite ONLY file:line references that appear in a read_file / code_search result above. "
                 "Re-read the file to get the right path/line, or rewrite the answer to avoid the bad "
                 "citation. Do NOT invent file paths or line numbers.")
    return "\n".join(lines)
