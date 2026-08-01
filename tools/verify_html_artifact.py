"""Gates for the HTML-artifact feature. No LLM, no live DB, no browser.

The point of this file is that the SECURITY properties are asserted mechanically, because every one
of them is a single-token edit away from being silently undone: adding `allow-same-origin` to the
sandbox, widening `img-src` to `https:`, adding a second `srcDoc` somewhere, or "fixing" the export
to inline the artifact's markup are all one-line changes that look harmless in a diff and each one
re-opens the exception this feature carves out of SEC-019.

    python3 -m tools.verify_html_artifact
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FE = os.path.join(ROOT, "frontend")

_p = _f = 0
_group = ""


def group(name):
    global _group
    _group = name
    print(f"\n── {name} " + "─" * max(0, 66 - len(name)))


def ok(label, cond, extra=""):
    global _p, _f
    if cond:
        _p += 1
        print(f"PASS  {label}" + (f" — {extra}" if extra else ""))
    else:
        _f += 1
        print(f"FAIL  {label}" + (f" — {extra}" if extra else ""))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
        return fh.read()


def walk_app_sources():
    """Every source file of the MAIN frontend app (admin-portal is a separate app with its own,
    fully-sandboxed `sandbox=""` email preview — not in scope here)."""
    for sub in ("app", "components", "lib"):
        base = os.path.join(FE, sub)
        for dirpath, dirnames, files in os.walk(base):
            dirnames[:] = [d for d in dirnames if d not in ("node_modules", ".next")]
            for fn in files:
                if fn.endswith((".js", ".jsx", ".ts", ".tsx")):
                    full = os.path.join(dirpath, fn)
                    with open(full, encoding="utf-8") as fh:
                        yield os.path.relpath(full, ROOT), fh.read()


# ── G1: exactly one renderer of untrusted HTML ───────────────────────────────────────────────────
group("g1_single_renderer")
FRAME = "frontend/components/common/HtmlArtifactFrame.js"
src_files, sandbox_files = [], []
for rel, body in walk_app_sources():
    # an ATTRIBUTE, not a mention in prose
    if re.search(r"\bsrcDoc\s*=\s*\{", body):
        src_files.append(rel)
    if re.search(r"\bsandbox\s*=\s*[\"{]", body):
        sandbox_files.append(rel)
ok("srcDoc is rendered in exactly one file", src_files == [FRAME], str(src_files))
EXPORT_FILE = "frontend/lib/pageExport.js"
# There are now TWO places that render an artifact: the app's frame, and the EXPORT (the user asked
# for their design in the exported file). Counting renderers is therefore no longer the invariant —
# what matters is that EVERY sandbox in the app grants `allow-scripts` and NOTHING else, so an
# artifact can never obtain this document's origin wherever it is rendered.
ok("sandbox= appears only in the frame and the exporter",
   sorted(sandbox_files) == sorted([FRAME, EXPORT_FILE]), str(sandbox_files))
for rel, body in walk_app_sources():
    for tokens in re.findall(r'sandbox\s*=\s*"([^"]*)"', body):
        ok(f"sandbox in {rel.split('/')[-1]} grants ONLY allow-scripts",
           tokens.split() == ["allow-scripts"], repr(tokens))

frame = read(FRAME)
ok("the sandbox grants allow-scripts", 'sandbox="allow-scripts"' in frame)
for tok in ("allow-same-origin", "allow-popups", "allow-top-navigation", "allow-downloads",
            "allow-modals", "allow-forms", "allow-pointer-lock"):
    # present in the explanatory comment, never in the attribute itself
    attr = re.search(r'sandbox="([^"]*)"', frame)
    ok(f"sandbox does NOT grant {tok}", tok not in (attr.group(1) if attr else ""))
ok("iframe zeroes Permissions-Policy", 'allow=""' in frame)
ok("iframe sends no referrer", 'referrerPolicy="no-referrer"' in frame)

# ── G2: the CSP closes each named channel ────────────────────────────────────────────────────────
group("g2_csp")
for directive, why in [
    ("default-src 'none'", "fetch/XHR/WebSocket/beacon exfil"),
    ("img-src data:", "pixel exfil"),
    ("form-action 'none'", "credential-harvest POST (does NOT fall back to default-src)"),
    ("base-uri 'none'", "<base> hijack"),
    ("script-src 'unsafe-inline'", "the artifact's own inline script may run"),
    ("style-src 'unsafe-inline'", "the artifact's own inline style may apply"),
    ("webrtc 'block'", "WebRTC data channel is not covered by connect-src"),
    ("frame-src 'none'", "nested frames"),
    ("child-src 'none'", "nested browsing contexts"),
    ("object-src 'none'", "plugins"),
    ("worker-src 'none'", "workers"),
    ("manifest-src 'none'", "manifest"),
]:
    ok(f"CSP has {directive}", directive in frame, why)
ok("img-src is NOT widened to https:", not re.search(r"img-src[^\"]*https:", frame),
   "a remote <img> is a working exfil channel")
def strip_comments(js):
    """Assertions about BEHAVIOUR must read code, not prose. This file explains at length why there
    is no prompt bridge, and a naive grep for `sendPrompt` matches that explanation."""
    js = re.sub(r"/\*[\s\S]*?\*/", "", js)
    return re.sub(r"^\s*//.*$", "", js, flags=re.M)


_frame_code = strip_comments(frame)
ok("there is NO prompt/eval bridge back into the app",
   "sendPrompt" not in _frame_code and "__atmosWidget" not in _frame_code,
   "an artifact is shared — its author is not its viewer")
ok("the frame accepts exactly ONE message shape, and it only sets height",
   _frame_code.count("__atmosArtifact") == 2 and "setH(" in _frame_code,
   "one emit in the injected reporter, one check in the listener")
ok("postMessage identity is the frame, not the origin",
   "e.source !== win" in frame,
   'every opaque-origin frame reports origin "null"')

# ── G3: the export must ESCAPE, never inline ─────────────────────────────────────────────────────
group("g3_export_is_inert")
exp = read("frontend/lib/pageExport.js")
ok("blockHtml has an explicit html_artifact case", "case 'html_artifact':" in exp)
# The export now EMBEDS the design — but only ever inside a sandboxed frame, and only as an ESCAPED
# srcdoc attribute. The rule this gate protects is unchanged: the artifact's markup must never reach
# the export document as MARKUP, because exportPagePdf renders that document in a SAME-ORIGIN,
# UNSANDBOXED iframe and exportPageHtml hands it to the user as a file.
ok("…and it embeds the document only through an escaped srcdoc",
   'srcdoc="${esc(doc)}"' in exp)
ok("…on a frame that is sandboxed", 'sandbox="allow-scripts"' in exp)
ok("…never as raw markup", "${doc}" not in exp,
   "an unescaped interpolation would write the artifact into this document as live markup")
ok("…and it cards instead of embedding when the document is unavailable OR the target is a PDF",
   "if (!doc || isPdf(extra))" in exp)
ok("markdown export names it rather than inlining it",
   "html_artifact" in exp.split("function blockHtml")[0])

# ── G4: every silent block-type consumer learned the type ────────────────────────────────────────
group("g4_block_consumers")
store = read("pages/store.py")
ok("BLOCK_TYPES contains html_artifact", '"html_artifact"' in store.split("_DB_PROP_TYPES")[0])
ok("_clean_block has an html_artifact branch", 'elif t == "html_artifact":' in store,
   "without it the type is coerced to paragraph and every field but text is DROPPED")
ok("the reference is stored as '' never None", 'out["artifact_id"] = str(b.get("artifact_id") or "")' in store,
   "collab.Room.seed SKIPS a None value, so the key would vanish from the Y.Doc")
ok("duplicate_page REMAPS the reference", "html_map.get(nb.get(\"artifact_id\")" in store,
   "a verbatim copy would leave two pages editing one document")
ok("delete_page cascades the artifacts", "_hart.delete_for_pages" in store)
ok("_page_text harvests 'title' (feeds prune_orphan_comments, which DELETES)",
   '"latex", "title", "description"' in store)

ed = read("frontend/components/pages/PageEditor.js")
ok("PageEditor renders the block", "html_artifact' ) " not in ed and "<HtmlBlock" in ed)
ok("…and treats it as NON-TEXT", "'spreadsheet', 'html_artifact']" in ed,
   "otherwise Backspace on the next paragraph swallows text into an ignored .text field")
ro = read("frontend/components/pages/ReadonlyBlocks.js")
ok("ReadonlyBlocks names it instead of an empty <p>", "html_artifact" in ro)

# ── G5: the page surface does not auto-run someone else's document ───────────────────────────────
group("g5_no_autorun_on_a_shared_page")
blk = read("frontend/components/pages/HtmlBlock.js")
ok("the Pages block passes autoRun={false}", "autoRun={false}" in blk,
   "a page is shared — its author is usually not its viewer")
ok("the chat panel DOES auto-run (the author just asked for it)",
   "autoRun" in read("frontend/components/assistant-ui/side-panel.tsx"))

# ── G6: the model is told not to put HTML in prose ───────────────────────────────────────────────
group("g6_no_html_in_chat")
route = read("frontend/app/api/aichat/route.ts")
ok("there is an explicit never-put-HTML-in-your-reply rule", "NEVER PUT HTML IN YOUR REPLY" in route)
ok("…and it names the real reason (markdown STRINGIFIES tags)",
   "prints the tags as literal text" in route,
   "react-markdown/lib/index.js turns a raw node into {type:'text'} — verified")
ok("the escape hatch is a fenced block when the user asks to SEE code", "```html" in route)
ok("render_html is registered as a tool", "render_html: tool({" in route)
ok("the tool returns METADATA ONLY", "artifact_id: d.artifact?.id" in route
   and "html: input.html" not in route.split("render_html")[1].split("export_page")[0].split("return")[-1],
   "a 100 KB document would be ~30k tokens replayed every turn")

# ── G7: the backend refuses what cannot be rendered ──────────────────────────────────────────────
group("g7_backend")
ha = read("pages/html_artifacts.py")
ok("a truncated document is REFUSED, not stored", '"</html>" not in low' in ha,
   "an unterminated <script> swallows the rest of the document")
ok("oversize is refused rather than truncated", "document too large" in ha)
ok("create() is idempotent on draft_id", "WHERE draft_id=:d" in ha)
ok("the module states the iframe is the boundary", "does NOT sanitise" in ha)
srv = read("server.py")
for r in ("/api/pages/html-draft", "/api/pages/html-artifact/{aid}", "/api/pages/export-html"):
    ok(f"route {r} exists", f'"{r}"' in srv)
routes = re.findall(r'@app\.(?:post|get)\("(/api/pages[^"]*)"\)', srv)
pid_at = [i for i, r in enumerate(routes) if r == "/api/pages/{pid}"]
for lit in ("/api/pages/html-draft", "/api/pages/html-artifact/{aid}", "/api/pages/export-html"):
    ok(f"{lit} registers ABOVE /api/pages/{{pid}}",
       routes.index(lit) < min(pid_at) if pid_at else True,
       "FastAPI matches in order; pid would bind the literal word")

print("\n" + "=" * 74)
print(f"{_p} passed, {_f} failed")
sys.exit(1 if _f else 0)
