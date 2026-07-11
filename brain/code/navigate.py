"""Regex CALL-GRAPH navigation (Phase C) — no Tree-sitter. Find where a symbol is DEFINED, where it is
REFERENCED/called, and a 1-hop call graph (callers + callees). Heuristic but language-agnostic and fast;
the agent uses it to TRACE code paths ('who calls this', 'what does this call', 'where is X defined') the
way Claude Code does. Pairs with the semantic index (index.py) — semantic search finds the RIGHT code,
trace_calls walks the structure around it.
"""
import os
import re

CODE_ROOT = os.path.abspath(os.environ.get("CODE_AGENT_ROOT",
                                           os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
_SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv", "dist", "build",
              ".cache", ".pytest_cache", ".mypy_cache", "coverage", ".turbo", "out", ".vercel",
              "site-packages", ".idea", ".vscode", "admin-portal"}
_CODE_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".rb", ".java", ".rs",
             ".c", ".h", ".cpp", ".cc"}
# sensitive files never surfaced (mirrors brain.code.index._SENSITIVE_RX / agentloop.tools_code —
# never hand the model a hardcoded secret/credential line from a walked source file)
_SENSITIVE_RX = re.compile(
    r"(?i)(^\.env($|\.)|env\.(local|production|development|prod)$|^\.envrc$|\.(pem|key|p12|pfx)$|"
    r"(^|_)id_rsa|(^|_)id_ed25519|secret|credential|(^|[._-])creds?([._-]|$)|"
    r"(^|[._-])(token|apikey|api_key|passwd|password)([._-]|$)|\.npmrc$|\.pypirc$|\.netrc$|"
    r"\.htpasswd$|^chat_messages\.jsonl$|\.jsonl$|\.bak$|backup|_enc_key$|\.enc_key$|"
    r"service.?account.*\.json$|\.sqlite\d?$|\.db$)")
MAX_HITS = int(os.environ.get("CODE_NAV_MAX_HITS", "60"))
# language keywords / globals that look like calls but aren't user functions (filtered from callees)
_NOISE = {"if", "for", "while", "switch", "catch", "return", "function", "def", "class", "print",
          "console", "await", "async", "yield", "import", "from", "require", "typeof", "new", "in",
          "and", "or", "not", "is", "True", "False", "None", "null", "undefined", "self", "this",
          "super", "len", "str", "int", "list", "dict", "set", "range", "map", "filter", "isinstance",
          "Array", "Object", "String", "Number", "Boolean", "Math", "JSON", "Promise", "useState",
          "useEffect", "useRef", "useCallback", "useMemo",
          # common builtins / helpers that are calls but rarely the interesting callee
          "max", "min", "round", "bool", "abs", "sum", "sorted", "enumerate", "zip", "any", "all",
          "repr", "hash", "id", "type", "float", "tuple", "getattr", "setattr", "hasattr", "open",
          "next", "iter", "format", "join", "split", "strip", "get", "append", "items", "keys",
          "values", "lower", "upper", "replace", "startswith", "endswith", "encode", "decode"}


def _is_sensitive(path):
    return bool(_SENSITIVE_RX.search(os.path.basename(path or "")))


def _iter_files(root):
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in _SKIP_DIRS]
        for f in fn:
            if os.path.splitext(f)[1].lower() in _CODE_EXT and not _is_sensitive(f):
                yield os.path.join(dp, f)


def _read(fp):
    try:
        with open(fp, "r", encoding="utf-8", errors="ignore") as f:
            return f.readlines()
    except OSError:
        return []


def find_definition(symbol, root=None):
    """Lines that DEFINE `symbol` (def/class/function/const-arrow/assignment/method)."""
    root = root or CODE_ROOT
    sym = re.escape(symbol)
    defrx = re.compile(
        rf"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?"
        rf"(?:def\s+{sym}\b|class\s+{sym}\b|function\s+{sym}\b|interface\s+{sym}\b|type\s+{sym}\b|"
        rf"enum\s+{sym}\b|struct\s+{sym}\b|fn\s+{sym}\b|func\s+(?:\([^)]*\)\s*)?{sym}\b|"
        rf"(?:const|let|var)\s+{sym}\s*=|{sym}\s*[:=]\s*(?:async\s*)?\([^)]*\)\s*=>|"
        rf"{sym}\s*\([^)]*\)\s*\{{|"
        # plain module/class-level ASSIGNMENT of a constant/var: `CLONE_MAX_MB = …`, `x: int = …`
        rf"{sym}\s*(?::\s*[^=\n]+?)?\s*=(?!=))")
    hits = []
    for fp in _iter_files(root):
        for i, ln in enumerate(_read(fp), 1):
            if defrx.match(ln):
                hits.append({"file": os.path.relpath(fp, root), "line": i, "text": ln.rstrip()[:200]})
                if len(hits) >= MAX_HITS:
                    return hits
    return hits


def find_references(symbol, root=None, exclude_defs=True):
    """Lines that REFERENCE `symbol` (calls, imports, JSX). Excludes its own definition lines by default."""
    root = root or CODE_ROOT
    sym = re.escape(symbol)
    refrx = re.compile(rf"\b{sym}\b")
    defrx = re.compile(rf"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?"
                       rf"(?:def|class|function|const|let|var|interface|type|enum|struct|fn|func)\s+{sym}\b")
    hits = []
    for fp in _iter_files(root):
        for i, ln in enumerate(_read(fp), 1):
            if refrx.search(ln):
                if exclude_defs and defrx.match(ln):
                    continue
                hits.append({"file": os.path.relpath(fp, root), "line": i, "text": ln.strip()[:200]})
                if len(hits) >= MAX_HITS:
                    return hits
    return hits


def _body_after(lines, start_idx):
    """A heuristic body block for the definition at `start_idx` (0-based). Python: until dedent;
    brace languages: until braces balance (cap ~120 lines)."""
    head = lines[start_idx]
    indent = len(head) - len(head.lstrip())
    if head.lstrip().startswith(("def ", "class ")) and ":" in head and "{" not in head:
        out = [head]                                          # Python: collect until a line dedents to <= indent
        for ln in lines[start_idx + 1:start_idx + 400]:
            if ln.strip() and (len(ln) - len(ln.lstrip())) <= indent:
                break
            out.append(ln)
        return out
    depth, started, out = 0, False, []                        # brace languages
    for ln in lines[start_idx:start_idx + 400]:
        out.append(ln)
        depth += ln.count("{") - ln.count("}")
        if "{" in ln:
            started = True
        if started and depth <= 0:
            break
    return out


def trace_calls(symbol, root=None):
    """A 1-hop call graph for `symbol`: its definition(s), its CALLERS (who references it), and its
    CALLEES (functions it calls in its own body)."""
    root = root or CODE_ROOT
    defs = find_definition(symbol, root)
    callers = find_references(symbol, root, exclude_defs=True)
    callers = [c for c in callers if not re.search(r"\b(import|from|require)\b", c["text"])][:MAX_HITS]
    callees = []
    if defs:
        d = defs[0]
        fp = os.path.join(root, d["file"])
        lines = _read(fp)
        body = _body_after(lines, d["line"] - 1)
        seen = set()
        # a call NOT preceded by '.' or a word char → a free function/component call (not a `.method()`)
        callrx = re.compile(r"(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(")
        for ln in body:
            code = ln.split("#", 1)[0]                          # ignore trailing comments
            for m in callrx.finditer(code):
                name = m.group(1)
                if name == symbol or name in _NOISE or name in seen or len(name) < 2:
                    continue
                if name.isupper():                              # ALL-CAPS → a constant / prompt-string word, not a call
                    continue
                seen.add(name)
                callees.append(name)
        callees = callees[:40]
    return {"symbol": symbol, "definitions": defs, "callers": callers[:MAX_HITS], "callees": callees}
