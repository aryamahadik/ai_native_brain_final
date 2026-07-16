"""agentloop docs tools — let the chat agent SEARCH + READ the product's own Help & docs.

Two tools, so the assistant can answer "how do I …" / "how does X work" questions and their
follow-ups from the REAL documentation instead of guessing:

  - search_docs(query): rank the help pages by relevance, return the top matches (id · title · lede).
  - read_doc(doc_id):   return one full page as clean text so the agent explains from it and names it.

The corpus is the SAME content the Help & docs UI renders — parsed from
`frontend/components/help/docsContent.js` (the generated source of truth). No new content, no DB, no
network: static in-repo docs, loaded once and cached by mtime. If the file is missing the tools are
not registered at all (the agent never offers a broken tool).
"""
import json
import os
import re
import threading

from . import registry

_DOCS_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "frontend", "components", "help", "docsContent.js",
)

# Reader-typed words a page never literally says — mirrors HelpPage.js's ALIAS map so the agent's
# search lands on the same page the docs UI's search would (e.g. "dnd" → the notifications page).
_ALIAS = {
    "permissions-and-seats": "role roles admin access seat billing licence",
    "track-your-own-work": "dnd notifications alerts mute",
    "talk-to-your-team": "e2ee encrypted encryption secure dm slack discord",
    "tag-evidence": "e2ee encrypted signal capture",
    "how-vernais-knows-things": "kg graph ontology",
    "find-a-root-cause": "rca why investigate investigation question query prompt write",
    "build-the-graph": "kg brain reindex rebuild",
    "no-evidence": "empty blank nothing missing",
    "workspaces-and-privacy": "isolation tenant security",
    "supported-tools": "integrations catalog connectors",
    "connect-a-tool": "integration oauth credentials sync purge",
    "models-and-thinking": "reasoning effort llm model",
    "limits-and-caps": "quota cap maximum rate limit",
    "see-who-did-what": "audit history log trail",
    "watch-what-you-shipped": "launches outcome metric portfolio",
    "scrape-the-web": "scrape crawl web pages sources config",
    "write-a-scrape-request": "scrape query keywords sources",
    "choose-your-answer": "lane investigation lookup web chat which tool",
    "direct-the-ai": "force lane web search thinking effort stop",
}

# Query words that carry no ranking signal — so "how do i write a good investigation query" scores on
# {write, good, investigation, query}, not on {how, do, i, a}.
_STOP = frozenset(
    "a an the of to in on at for and or is are am be do does how what when where which who why can "
    "could should would will i me my we our you your it its this that these those with as by from "
    "about into if then so no not use using get got make made want need help".split()
)

_lock = threading.Lock()
_cache = {"mtime": None, "docs": None, "group": None, "index": None}


def _flatten(node, out):
    if isinstance(node, str):
        out.append(node)
    elif isinstance(node, list):
        for x in node:
            _flatten(x, out)
    return out


def _tokens(s):
    return [t for t in re.findall(r"[a-z0-9]+", (s or "").lower()) if len(t) > 1 and t not in _STOP]


def _load():
    """Parse DOCS + GROUP_OF from docsContent.js, cached by mtime. Returns (docs, group, index) or
    (None, None, None) when the file is absent/unparseable — callers degrade honestly."""
    try:
        mt = os.path.getmtime(_DOCS_PATH)
    except OSError:
        return None, None, None
    with _lock:
        if _cache["mtime"] == mt and _cache["docs"] is not None:
            return _cache["docs"], _cache["group"], _cache["index"]
        try:
            src = open(_DOCS_PATH, encoding="utf-8").read()
            m = re.search(r"export const DOCS = (\{.*?\});\n\nexport const GROUP_OF", src, re.S)
            g = re.search(r"export const GROUP_OF = (\{.*?\});", src, re.S)
            if not m:
                return None, None, None
            docs = json.loads(m.group(1))
            group = json.loads(g.group(1)) if g else {}
        except Exception:                                  # noqa: BLE001 — a malformed docs file must not crash chat
            return None, None, None
        index = []
        for did, d in docs.items():
            body = " ".join(_flatten(d.get("blocks", []), [])).lower()
            index.append({
                "id": did,
                "title": d.get("title", ""),
                "lede": d.get("lede", ""),
                "group": group.get(did, ""),
                "t": (d.get("title", "") + " " + _ALIAS.get(did, "")).lower(),   # title + aliases
                "l": (d.get("lede", "") or "").lower(),
                "b": body,
                "blocks": d.get("blocks", []),
            })
        _cache.update(mtime=mt, docs=docs, group=group, index=index)
        return docs, group, index


def _search(query, k=5):
    _, _, index = _load()
    if not index:
        return []
    ql = (query or "").lower().strip()
    qtok = _tokens(query)
    scored = []
    for e in index:
        s = 0.0
        # exact-phrase bonus (the docs UI's substring behaviour), title > lede > body
        if ql and ql in e["t"]:
            s += 6
        elif ql and ql in e["l"]:
            s += 4
        elif ql and ql in e["b"]:
            s += 2
        # token coverage — this is what makes a natural-language question rank sensibly
        for tk in qtok:
            if tk in e["t"]:
                s += 3
            elif tk in e["l"]:
                s += 2
            elif tk in e["b"]:
                s += 1
        if s > 0:
            scored.append((s, e))
    scored.sort(key=lambda x: (-x[0], x[1]["id"]))
    return [e for _, e in scored[:k]]


def _snippet(entry, qtok, cap=200):
    """The body sentence that covers the most query tokens — a preview so the model can tell whether
    the page is worth a full read."""
    best, best_hits = "", 0
    for b in entry.get("blocks", []):
        for s in _flatten(b, []):
            low = s.lower()
            hits = sum(1 for t in qtok if t in low)
            if hits > best_hits and len(s.split()) >= 4:
                best, best_hits = s, hits
    snip = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", best)
    snip = re.sub(r"[`*]", "", snip).strip()
    return (snip[:cap].rsplit(" ", 1)[0] + "…") if len(snip) > cap else snip


def _un(s):
    # cross-links → their label; keep `code` and **bold** (they read fine as plain markdown)
    return re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", str(s))


_CALLOUT_LABEL = {"accent": "But", "warn": "Careful", "tip": "Tip", "note": "Note", "info": "Note"}


def _block_text(b):
    t = b[0]
    if t == "h2":
        return "\n## " + _un(b[1])
    if t == "h3":
        return "### " + _un(b[1])
    if t == "p":
        return _un(b[1])
    if t == "quote":
        return "> " + _un(b[1])
    if t == "rule":
        return "---"
    if t == "list":
        return "\n".join("- " + _un(x) for x in b[1])
    if t == "cols":
        return "\n".join("**%s** — %s" % (c[0], _un(c[1])) for c in b[1])
    if t == "callout":
        return "**%s:** %s" % (_CALLOUT_LABEL.get(b[1], str(b[1]).title()), _un(b[2]))
    if t == "steps":
        return "\n".join("%d. **%s** — %s" % (i + 1, _un(s[0]), _un(s[1])) for i, s in enumerate(b[1]))
    if t == "code":
        return "```%s\n%s\n```" % (b[1], b[2])
    if t == "try":
        return "Example prompt to try: `%s`" % b[1]
    if t == "pair":
        why = (" (" + _un(b[4]) + ")") if len(b) > 4 and b[4] else ""
        return "%s — less effective: `%s` / more effective: `%s`%s" % (_un(b[1]), b[2], b[3], why)
    if t == "table":
        rows = ["| " + " | ".join(b[1]) + " |", "| " + " | ".join("---" for _ in b[1]) + " |"]
        rows += ["| " + " | ".join(_un(c) for c in r) + " |" for r in b[2]]
        return "\n".join(rows)
    if t == "anti":
        return "\n".join("**%s** — %s Fix: %s" % (_un(a[0]), _un(a[1]), _un(a[2])) for a in b[1])
    if t == "thumb":
        return "\n".join("- %s ≈ %s" % (_un(r[0]), r[1]) for r in b[1])
    if t == "limit":
        return "\n".join("- **%s** — %s Do instead: %s" % (_un(l[0]), _un(l[1]), _un(l[2])) for l in b[1])
    if t == "faq":
        return "\n".join("**%s** %s" % (f[0], _un(f[1])) for f in b[1])
    if t == "params":
        return "\n".join("- `%s` (%s)%s — %s" % (p[0], p[1], " required" if p[2] else "", _un(p[3])) for p in b[1])
    if t == "related":
        return "Related pages: " + ", ".join((r[1] if len(r) > 1 else r[0]) for r in b[1])
    return ""   # 'contents' (the jump list) and any unknown block → nothing


def _render(did):
    docs, group, _ = _load()
    d = docs.get(did) if docs else None
    if not d:
        return None
    parts = ["# " + d.get("title", did)]
    if group and group.get(did):
        parts.append("_Help & docs · %s_" % group[did])
    parts += ["", "> " + _un(d.get("lede", "")), ""]
    for b in d.get("blocks", []):
        txt = _block_text(b)
        if txt:
            parts.append(txt)
    return "\n\n".join(parts).strip()


# ── tool handlers (the _exec_tool generator contract) ─────────────────────────────────
def _search_docs(args, trace):
    q = (args.get("query") or "").strip()
    yield {"type": "step", "step": {"kind": "search", "title": "Searching Help & docs", "detail": q[:60]}}
    if not q:
        yield ("__result__", "search_docs needs a `query` — what the user wants to do or understand.")
        return
    hits = _search(q, int(args.get("k") or 5))
    if not hits:
        yield ("__result__", f"No help pages match {q!r}. The docs cover using Vernais itself "
                             "(asking questions, evidence, initiatives, team, limits) — not general topics.")
        return
    trace.append(("search_docs", f"{len(hits)} hit(s)"))
    qtok = _tokens(q)
    lines = [f"Top Help & docs pages for {q!r}:", ""]
    for h in hits:
        lines.append(f"• [{h['id']}] {h['title']} — {h['lede']}")
        snip = _snippet(h, qtok)
        if snip:
            lines.append(f"    “{snip}”")
    lines.append("")
    lines.append("Call read_doc(doc_id) with an id in [brackets] to read the full page, then answer from "
                 "it and name the page (e.g. \"see the Find the root cause page in Help & docs\").")
    yield ("__result__", "\n".join(lines))


def _read_doc(args, trace):
    did = (args.get("doc_id") or args.get("id") or "").strip()
    yield {"type": "step", "step": {"kind": "doc", "title": "Reading a help page", "detail": did[:50]}}
    if not did:
        yield ("__result__", "read_doc needs a `doc_id` (an id from search_docs).")
        return
    text = _render(did)
    if not text:
        alts = _search(did, 3)
        hint = ("; ".join(f"{h['id']} ({h['title']})" for h in alts)) if alts else ""
        yield ("__result__", f"No help page with id {did!r}."
                             + (f" Closest: {hint}. Use one of these ids." if hint else " Run search_docs first."))
        return
    trace.append(("read_doc", did))
    yield ("__result__", "HELP PAGE (answer from this; cite the page by name):\n\n" + text)


def register_all():
    docs, _, _ = _load()
    if not docs:
        print("[agentloop] tools_docs: docsContent.js not found — docs tools not registered")
        return
    registry.register(
        "search_docs",
        description=(
            "Search Vernais's OWN Help & documentation — how to USE the product: writing a good "
            "investigation/why question, choosing between investigation vs data lookup vs web vs chat, "
            "using web search, running a web scrape and its settings, tagging a chat message or page into "
            "an initiative, connecting tools, permissions & seats, initiatives, the Act board, limits & "
            "caps, and more. Use this whenever the user asks HOW to do something in Vernais, how a feature "
            "works, what a setting means, why something behaves a certain way, or a FOLLOW-UP about product "
            "usage — then read the best page and explain from it. This is the product's real docs (grounded, "
            "up to date), NOT a web search. Returns the top matching pages with their ids."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string", "description": "what the user wants to do or understand"},
                                   "k": {"type": "integer", "description": "how many pages to return (default 5)"}},
                    "required": ["query"]},
        handler=_search_docs)
    registry.register(
        "read_doc",
        description=(
            "Read the FULL text of one Help & docs page by its id (an id returned by search_docs). Returns "
            "the whole page — steps, examples, limits, gotchas — so you can explain it accurately and answer "
            "follow-ups. After reading, answer in your own words and name the page so the user can find it."),
        parameters={"type": "object",
                    "properties": {"doc_id": {"type": "string", "description": "a page id from search_docs, e.g. find-a-root-cause"}},
                    "required": ["doc_id"]},
        handler=_read_doc)
