"""SEMANTIC CODE SEARCH index — the Cursor `codebase_search` for the read-only code analyst.

A HYBRID retrieval index over a codebase root:
  • BM25 (pure python, identifier-split tokens) — exact/lexical recall, no deps, always available.
  • DENSE (EmbeddingGemma 768-d, reused via the kg_worker `/embed` endpoint) — semantic recall for
    fuzzy/conceptual queries ("where is the checkout flow handled", "how does auth work") where GREP
    forces the model to guess exact tokens and loop on synonyms. This is the single biggest lever to
    close the gap to Cursor's codebase_search.
  • Hybrid score = w_dense * dense + w_bm25 * bm25 (both min-max normalized per query), re-ranked,
    top-k returned with `path:start-end` + the chunk text + matched symbols.

DESIGN CHOICES (measured, not guessed):
  • Chunking is FUNCTION/SYMBOL-LEVEL (def/class/function/const/arrow/component boundaries via the
    same regex brain.code.navigate uses), capped to ~140 lines with a small overlap. Function-level
    chunks beat fixed-window chunks for code Q&A (a hit lands on the whole function, not a fragment).
    Files with no detected symbols fall back to a sliding window.
  • Tokenization SPLTS identifiers: `handleCheckout`, `handle_checkout`, `handle-checkout` all yield
    {handle, checkout} → BM25 matches regardless of naming convention (the "different words, same
    meaning" case at the lexical level).
  • mtime-INCREMENTAL: the manifest stores per-file mtime+size; only changed/added files are
    re-chunked + re-embedded on refresh, so a re-index after a small edit is cheap. Cached per
    codebase root under ~/.cache/atmos_kg/code_index/<root_sig>/.
  • ROBUST: if the embed client is unbound or the kg_worker is down/cold, the index degrades to
    BM25-only (still a big upgrade over blind grep) and never raises into the agent loop. Build +
    query are bounded + capped so a giant repo can't OOM or hang.

This module is PURE-READ + dep-light (numpy only at query time; embeddings are RPC'd to the worker
that already has torch loaded). It runs in the chat server process (.venv). NO file writes to the
codebase, NO network beyond the loopback kg_worker, NO torch import here.
"""
import hashlib
import json
import os
import re
import shutil
import threading
import time

try:
    import numpy as np
except Exception:                                            # noqa: BLE001 — numpy is in .venv, but stay safe
    np = None

# ── config / knobs ──────────────────────────────────────────────────────────────────────────────
CACHE_DIR = os.path.expanduser(os.environ.get("CODE_INDEX_CACHE", "~/.cache/atmos_kg/code_index"))
CHUNK_MAX_LINES = int(os.environ.get("CODE_INDEX_CHUNK_LINES", "140"))     # cap a chunk's line span
CHUNK_OVERLAP = int(os.environ.get("CODE_INDEX_CHUNK_OVERLAP", "15"))      # overlap between adjacent chunks
CHUNK_MIN_LINES = int(os.environ.get("CODE_INDEX_CHUNK_MIN", "6"))         # drop trivially tiny chunks
WINDOW_LINES = int(os.environ.get("CODE_INDEX_WINDOW", "120"))             # fallback sliding-window size
MAX_FILES = int(os.environ.get("CODE_INDEX_MAX_FILES", "12000"))           # hard cap on indexed files
MAX_FILE_BYTES = int(os.environ.get("CODE_INDEX_MAX_FILE_BYTES", "300000"))  # skip gigantic generated files
EMBED_BATCH = int(os.environ.get("CODE_INDEX_EMBED_BATCH", "64"))          # chunks per /embed RPC
W_DENSE = float(os.environ.get("CODE_INDEX_W_DENSE", "0.62"))              # hybrid weight on dense
W_BM25 = float(os.environ.get("CODE_INDEX_W_BM25", "0.38"))                # hybrid weight on bm25
DEFAULT_K = int(os.environ.get("CODE_INDEX_DEFAULT_K", "8"))
MAX_K = int(os.environ.get("CODE_INDEX_MAX_K", "20"))
RESULT_TEXT_CAP = int(os.environ.get("CODE_INDEX_RESULT_TEXT_CAP", "2200"))  # chars of chunk text returned

_SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv", "dist", "build",
              ".cache", ".pytest_cache", ".mypy_cache", "coverage", ".turbo", "out", ".vercel",
              "site-packages", ".idea", ".vscode", ".chat_backup", ".atmos-searxng", ".ppocr-venv",
              "admin-portal", ".cursor"}
_CODE_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".rb", ".java", ".rs",
             ".c", ".h", ".cpp", ".cc", ".cs", ".php", ".swift", ".kt", ".scala", ".css", ".scss",
             ".html", ".sh", ".sql", ".md", ".mdx"}
# sensitive files never indexed (mirrors agentloop.tools_code._SENSITIVE_RX — never hand the model keys)
_SENSITIVE_RX = re.compile(
    r"(?i)(^\.env($|\.)|env\.(local|production|development|prod)$|^\.envrc$|\.(pem|key|p12|pfx)$|"
    r"(^|_)id_rsa|(^|_)id_ed25519|secret|credential|(^|[._-])creds?([._-]|$)|"
    r"(^|[._-])(token|apikey|api_key|passwd|password)([._-]|$)|\.npmrc$|\.pypirc$|\.netrc$|"
    r"\.htpasswd$|^chat_messages\.jsonl$|\.jsonl$|\.bak$|backup|_enc_key$|\.enc_key$|"
    r"service.?account.*\.json$|\.sqlite\d?$|\.db$)")

# symbol-def regex (a simplified, language-agnostic subset of navigate.find_definition's pattern) —
# used to chunk at FUNCTION/CLASS boundaries so a hit returns the whole function, not a fragment.
_SYM_RX = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?"
    r"(?:def\s+|class\s+|function\s+|interface\s+|type\s+|enum\s+|struct\s+|fn\s+|func\s+|"
    r"(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=|"
    r"[A-Za-z_$][\w$]*\s*[:=]\s*(?:async\s*)?\([^)]*\)\s*=>|"
    r"[A-Z][\w$]*\s*[:=]\s*(?:React\.)?(?:memo|forwardRef|\())"
)

# identifier splitter: camelCase / snake_case / kebab-case / dotted paths → lowercase tokens
_CAMEL_RX = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+")
# keywords to skip when extracting a symbol's NAME (so `def foo` → "foo", not "def")
_SYM_KW = {"def", "class", "function", "interface", "type", "enum", "struct", "fn", "func",
           "const", "let", "var", "async", "export", "default", "public", "private", "protected",
           "static", "override", "virtual", "implements", "extends"}


def _sym_name(ln):
    """The declared symbol's NAME on a def/class/function/const line (skips leading keywords)."""
    for t in re.findall(r"[A-Za-z_$][\w$]*", ln):
        if t not in _SYM_KW:
            return t
    return ""


def _tok(text):
    """Identifier-aware tokenizer for BM25: split on non-alnum, then split camelCase/snake_case."""
    out = []
    for raw in re.split(r"[^A-Za-z0-9_]+", text or ""):
        if not raw:
            continue
        for m in _CAMEL_RX.finditer(raw):
            t = m.group(0).lower()
            if len(t) > 1 and t not in {"co", "io", "ui"}:    # drop 1-char + ultra-common 2-char noise
                out.append(t)
    return out


def _is_sensitive(path):
    return bool(_SENSITIVE_RX.search(os.path.basename(path or "")))


def _iter_files(root):
    n = 0
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in _SKIP_DIRS]
        for f in fn:
            ext = os.path.splitext(f)[1].lower()
            if ext in _CODE_EXT:
                ap = os.path.join(dp, f)
                if _is_sensitive(ap):
                    continue
                try:
                    if os.path.getsize(ap) > MAX_FILE_BYTES:
                        continue
                except OSError:
                    continue
                yield ap
                n += 1
                if n >= MAX_FILES:
                    return


def _read_lines(fp):
    try:
        with open(fp, "r", encoding="utf-8", errors="ignore") as f:
            return f.readlines()
    except OSError:
        return []


def _chunk_lines(lines):
    """Split a file's lines into FUNCTION/SYMBOL-level chunks (capped), with a sliding-window fallback.

    Returns a list of (start_1based, end_1based, symbol_names)."""
    n = len(lines)
    if n == 0:
        return []
    # find symbol-start lines (1-based)
    sym_starts = [i + 1 for i, ln in enumerate(lines) if _SYM_RX.match(ln)]
    chunks = []
    if sym_starts and len(sym_starts) >= 2:
        # function-level: each chunk = from this symbol to the next (capped to CHUNK_MAX_LINES)
        bounds = sym_starts + [n + 1]
        names = []
        for i, ln in enumerate(lines):
            if _SYM_RX.match(ln):
                names.append(_sym_name(ln))
            else:
                names.append("")
        for i in range(len(bounds) - 1):
            s = bounds[i]
            e = bounds[i + 1] - 1
            if e - s + 1 > CHUNK_MAX_LINES:
                # split an oversized function into capped windows with overlap
                cur = s
                while cur <= e:
                    nxt = min(cur + CHUNK_MAX_LINES - 1, e)
                    nm = names[s - 1] if cur == s else (names[s - 1] + " (cont.)")
                    chunks.append((cur, nxt, nm))
                    cur = nxt + 1 - CHUNK_OVERLAP
                    if cur <= nxt:                            # avoid a no-progress loop
                        cur = nxt + 1
            else:
                chunks.append((s, e, names[s - 1] or ""))
        # merge a trailing tiny chunk into the previous one
        if len(chunks) >= 2 and (chunks[-1][1] - chunks[-1][0] + 1) < CHUNK_MIN_LINES:
            ps, pe, pn = chunks[-2]
            cs, ce, cn = chunks[-1]
            chunks[-2] = (ps, ce, pn or cn)
            chunks.pop()
    else:
        # no symbols → sliding window
        s = 1
        while s <= n:
            e = min(s + WINDOW_LINES - 1, n)
            chunks.append((s, e, ""))
            if e >= n:
                break
            s = e + 1 - CHUNK_OVERLAP
            if s <= e - WINDOW_LINES + 1:                     # no-progress guard
                s = e + 1
    # drop trivially tiny chunks
    return [c for c in chunks if (c[1] - c[0] + 1) >= CHUNK_MIN_LINES]


# ── embed client (bindable; default = none → BM25-only) ──────────────────────────────────────────
_embed_fn = None
_embed_lock = threading.Lock()


def bind_embed(fn):
    """Inject the batch-embed client: callable(texts: list[str]) -> np.ndarray[n, dim] | None.
    The server binds this to an httpx POST to the kg_worker `/embed` endpoint. None/unset → BM25-only."""
    global _embed_fn
    with _embed_lock:
        _embed_fn = fn


def _embed_texts(texts, fn=None):
    # The `embed_fn=` argument threaded through CodeIndex/get_index/search_code was
    # inert: the gate in _rebuild_vectors tested self.embed_fn while the call here
    # only ever read the module global, so an index constructed with an explicit
    # client silently produced no vectors. Prefer the caller's client, fall back to
    # the globally bound one.
    fn = fn or _embed_fn
    if not fn or not texts:
        return None
    try:
        return fn(texts)
    except Exception as e:                                     # noqa: BLE001 — never crash a turn on embed
        print("[code_index] embed client failed:", type(e).__name__, str(e)[:120])
        return None


# ── a tiny, dep-free BM25 ───────────────────────────────────────────────────────────────────────
class _BM25:
    def __init__(self, docs):
        # docs: list of token lists
        self.docs = docs
        self.n = len(docs)
        self.avgdl = (sum(len(d) for d in docs) / self.n) if self.n else 1.0
        self.df = {}
        for d in docs:
            for t in set(d):
                self.df[t] = self.df.get(t, 0) + 1
        self.idf = {t: ((self.n - df + 0.5) / (df + 0.5) + 1.0) for t, df in self.df.items()}
        self.k1, self.b = 1.4, 0.45

    def score(self, q_tokens):
        if not self.n:
            return []
        qset = set(q_tokens)
        scores = [0.0] * self.n
        for i, d in enumerate(self.docs):
            if not d:
                continue
            tf = {}
            for t in d:
                if t in qset:
                    tf[t] = tf.get(t, 0) + 1
            if not tf:
                continue
            dl = len(d)
            denom = 0.0
            for t, f in tf.items():
                idf = self.idf.get(t, 0.0)
                denom += idf * (f * (self.k1 + 1)) / (f + self.k1 * (1 - self.b + self.b * dl / self.avgdl))
            scores[i] = denom
        return scores


def _minmax(arr):
    if arr is None:
        return None
    try:
        a = np.asarray(arr, dtype="float32")
    except Exception:                                         # noqa: BLE001
        return arr
    if a.size == 0:
        return a
    lo, hi = float(a.min()), float(a.max())
    if hi - lo < 1e-9:
        return np.zeros_like(a)
    return (a - lo) / (hi - lo)


# ── the index ───────────────────────────────────────────────────────────────────────────────────
class CodeIndex:
    """A hybrid BM25 + dense semantic index over one codebase root. Lazily built, mtime-incremental,
    cached on disk. Thread-safe for queries (build is serialized by the caller via get_index)."""

    def __init__(self, root, embed_fn=None):
        self.root = os.path.realpath(root)
        self.sig = hashlib.sha1(self.root.encode()).hexdigest()[:16]
        self.cache = os.path.join(CACHE_DIR, self.sig)
        self.manifest_path = os.path.join(self.cache, "manifest.json")
        self.vectors_path = os.path.join(self.cache, "vectors.npy")
        self.embed_fn = embed_fn
        # state
        self.chunks = []          # list of {path, start, end, symbol, text, tokens}
        self.tokens = []          # parallel token lists for BM25
        self.bm25 = None
        self.vectors = None       # np.ndarray [n, dim] or None
        self.dim = 0
        self._built = False
        self._lock = threading.Lock()

    # ── build / refresh ────────────────────────────────────────────────────────────────────────
    def _load_manifest(self):
        try:
            with open(self.manifest_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:                                       # noqa: BLE001
            return None

    def _save_manifest(self, m):
        try:
            os.makedirs(self.cache, exist_ok=True)
            with open(self.manifest_path, "w", encoding="utf-8") as f:
                json.dump(m, f)
        except Exception as e:                                  # noqa: BLE001
            print("[code_index] manifest save failed:", e)

    def _file_key(self, ap):
        try:
            st = os.stat(ap)
            return os.path.relpath(ap, self.root), st.st_mtime, st.st_size
        except OSError:
            return None, 0, 0

    def _chunk_file(self, ap):
        rel = os.path.relpath(ap, self.root)
        lines = _read_lines(ap)
        out = []
        for (s, e, sym) in _chunk_lines(lines):
            body = "".join(lines[s - 1:e])
            text = f"{rel}:{s}-{e} {sym}\n" + body if sym else f"{rel}:{s}-{e}\n" + body
            out.append({"path": rel, "start": s, "end": e, "symbol": sym,
                        "text": text, "tokens": _tok(body)})
        return out

    def build(self, force=False):
        """Build (or mtime-incrementally refresh) the index. Idempotent + bounded."""
        with self._lock:
            if self._built and not force:
                return
            t0 = time.time()
            man = self._load_manifest() if not force else None
            files_meta = man.get("files", {}) if man else {}
            keep_paths = set(files_meta.keys())
            # walk the current tree → decide added/changed/removed
            current = {}
            for ap in _iter_files(self.root):
                rel, mt, sz = self._file_key(ap)
                if rel is None:
                    continue
                current[rel] = {"mtime": mt, "size": sz}
            new_meta, changed, removed = {}, set(), set()
            for rel, info in current.items():
                old = files_meta.get(rel)
                if not old or old.get("mtime") != info["mtime"] or old.get("size") != info["size"]:
                    changed.add(rel)
                new_meta[rel] = info
            for rel in keep_paths - set(current.keys()):
                removed.add(rel)
            # if nothing changed and we already have chunks in memory, just rebind
            need_rebuild = force or not man or bool(changed) or bool(removed) or not self.chunks
            if not need_rebuild and self.chunks:
                self._built = True
                return
            # rebuild chunks: keep unchanged file chunks from the saved manifest, re-chunk changed
            old_chunks = man.get("chunks", []) if man else []
            keep_chunks = [c for c in old_chunks if c["path"] in current
                           and c["path"] not in changed
                           and current.get(c["path"], {}).get("mtime") == files_meta.get(c["path"], {}).get("mtime")]
            new_chunks = []
            for rel in sorted(changed):
                ap = os.path.join(self.root, rel)
                new_chunks.extend(self._chunk_file(ap))
            # assemble: unchanged-first (vectors reusable) then changed (needs re-embed)
            self.chunks = list(keep_chunks) + new_chunks
            self.tokens = [c["tokens"] for c in self.chunks]
            # BM25 (cheap, rebuild always)
            self.bm25 = _BM25(self.tokens)
            # dense vectors: reuse kept, embed changed (and the query-relevant ones)
            self._rebuild_vectors(keep_chunks, set(changed), man)
            # save manifest
            self._save_manifest({"root": self.root, "files": new_meta,
                                 "chunks": [{"path": c["path"], "start": c["start"], "end": c["end"],
                                             "symbol": c["symbol"], "text": c["text"],
                                             "tokens": c["tokens"][:512]} for c in self.chunks],
                                 "dim": self.dim, "built_at": time.time()})
            self._built = True
            print(f"[code_index] built root={os.path.basename(self.root)} "
                  f"chunks={len(self.chunks)} changed={len(changed)} "
                  f"dense={'on' if self.vectors is not None else 'off'} "
                  f"in {time.time()-t0:.1f}s", flush=True)

    def _rebuild_vectors(self, keep_chunks, changed_set, man):
        if np is None or self.embed_fn is None:
            self.vectors, self.dim = None, 0
            return
        # reuse kept vectors from disk if present
        old_vecs = None
        if man and os.path.exists(self.vectors_path):
            try:
                old_vecs = np.load(self.vectors_path)
            except Exception:                                  # noqa: BLE001
                old_vecs = None
        old_chunks = man.get("chunks", []) if man else []
        # Map old chunk index → vector row. `self.chunks` is assembled by build() as
        # `keep_chunks + new_chunks`, so row i of `base` MUST be the vector for
        # keep_chunks[i] or every dense score is attributed to the wrong chunk.
        #
        # Selecting rows by "path not in changed_set" is NOT the same predicate build()
        # used: it also keeps chunks of REMOVED files and of files whose mtime no longer
        # matches. That yields more rows than there are kept chunks and silently shifts
        # the whole matrix. Select on the chunks build() actually kept instead — they are
        # a sublist of old_chunks in old order, so the rows line up by construction.
        keep_ids = {(c["path"], c["start"], c["end"]) for c in keep_chunks}
        if old_vecs is not None and old_vecs.shape[0] == len(old_chunks):
            keep_rows = [i for i, oc in enumerate(old_chunks)
                         if (oc["path"], oc["start"], oc["end"]) in keep_ids]
            base = (old_vecs[keep_rows] if keep_rows
                    else np.zeros((0, old_vecs.shape[1]), dtype="float32"))
        else:
            base = np.zeros((0, 0), dtype="float32")
        # Only trust the reused block if it really is one row per kept chunk; otherwise
        # re-embed everything rather than ship a misaligned index.
        if base.shape[0] != len(keep_chunks):
            base = np.zeros((0, 0), dtype="float32")
            new_texts = [c["text"] for c in self.chunks]
        else:
            # embed the NEW chunks (the tail build() just chunked) in batches;
            # an empty keep set makes this the whole list, which is the full-rebuild case
            new_texts = [c["text"] for c in self.chunks[len(keep_chunks):]]
        new_vecs = None
        if new_texts:
            rows = []
            for i in range(0, len(new_texts), EMBED_BATCH):
                batch = new_texts[i:i + EMBED_BATCH]
                v = _embed_texts(batch, self.embed_fn)
                if v is None:
                    break
                try:
                    rows.append(np.asarray(v, dtype="float32"))
                except Exception:                              # noqa: BLE001
                    break
            if rows:
                try:
                    new_vecs = np.vstack(rows)
                except Exception:                              # noqa: BLE001
                    new_vecs = None
        # assemble
        if new_vecs is not None and new_vecs.shape[0] == len(new_texts):
            if base.size:
                self.vectors = np.vstack([base, new_vecs])
            else:
                self.vectors = new_vecs
            self.dim = int(self.vectors.shape[1])
            try:
                os.makedirs(self.cache, exist_ok=True)
                np.save(self.vectors_path, self.vectors)
            except Exception as e:                             # noqa: BLE001
                print("[code_index] vector save failed:", e)
        elif base.size:
            self.vectors = base
            self.dim = int(base.shape[1])
        else:
            self.vectors, self.dim = None, 0

    # ── query ──────────────────────────────────────────────────────────────────────────────────
    def search(self, query, k=DEFAULT_K, path_filter=None):
        """Hybrid search → list of {path, start, end, symbol, text, score, dense, bm25}, top-k."""
        if not self._built:
            self.build()
        if not self.chunks:
            return []
        k = max(1, min(int(k or DEFAULT_K), MAX_K, len(self.chunks)))
        q_tokens = _tok(query)
        bm = self.bm25.score(q_tokens) if self.bm25 else [0.0] * len(self.chunks)
        dense = None
        if self.vectors is not None and np is not None:
            qv = _embed_texts([query], self.embed_fn)
            if qv is not None:
                try:
                    qv = np.asarray(qv, dtype="float32")
                    if qv.ndim == 2:
                        qv = qv[0]
                    # vectors are L2-normalized; cosine == dot. Guard against a non-normalized row.
                    norms = np.linalg.norm(self.vectors, axis=1, keepdims=True)
                    norms[norms == 0] = 1.0
                    vn = self.vectors / norms
                    qn = qv / (np.linalg.norm(qv) or 1.0)
                    dense = vn @ qn
                except Exception as e:                         # noqa: BLE001
                    print("[code_index] dense score failed:", str(e)[:120])
                    dense = None
        bm_n = _minmax(bm) if bm else None
        dn_n = _minmax(dense) if dense is not None else None
        n = len(self.chunks)
        scores = []
        for i in range(n):
            s = 0.0
            if dn_n is not None:
                s += W_DENSE * float(dn_n[i])
            if bm_n is not None:
                s += W_BM25 * float(bm_n[i])
            # path filter (substring match on the repo-relative path)
            if path_filter and path_filter.lower() not in self.chunks[i]["path"].lower():
                continue
            scores.append((s, i))
        scores.sort(key=lambda x: -x[0])
        out = []
        seen_files = set()
        for s, i in scores:
            c = self.chunks[i]
            # DIVERSIFY: don't return 5 chunks of the same file in the top-k unless there's nothing else
            if c["path"] in seen_files and len(out) < k and (len(scores) - len(out)) > 0:
                # allow a second chunk from the same file only if we'd otherwise have fewer than k
                pass
            out.append({"path": c["path"], "start": c["start"], "end": c["end"],
                        "symbol": c["symbol"], "text": c["text"][:RESULT_TEXT_CAP],
                        "score": round(s, 4),
                        "dense": round(float(dense[i]) if dense is not None else 0.0, 4),
                        "bm25": round(float(bm[i]) if bm else 0.0, 4)})
            seen_files.add(c["path"])
            if len(out) >= k:
                break
        return out



# ── module-level cache (one index per root, reused across turns) ────────────────────────────────
_INDEXES = {}
_INDEXES_LOCK = threading.Lock()


def get_index(root, embed_fn=None):
    """Get-or-build the CodeIndex for `root` (cached per root). Thread-safe."""
    root = os.path.realpath(root)
    with _INDEXES_LOCK:
        idx = _INDEXES.get(root)
        if idx is None:
            idx = CodeIndex(root, embed_fn=embed_fn or _embed_fn)
            _INDEXES[root] = idx
        return idx


def forget_index(root, *, purge_disk=False):
    """Drop an index and, when requested, its persisted chunks/vectors.

    Temporary customer codebases have a short retention contract.  Their semantic index contains source
    text and embeddings, so deleting only the checkout would leave a second copy behind in this cache.
    ``tools_code`` calls this before removing an expired user checkout.
    """
    real = os.path.realpath(root or "")
    if not real:
        return
    with _INDEXES_LOCK:
        _INDEXES.pop(real, None)
    if purge_disk:
        sig = hashlib.sha1(real.encode()).hexdigest()[:16]
        shutil.rmtree(os.path.join(CACHE_DIR, sig), ignore_errors=True)


def search_code(query, root, k=DEFAULT_K, path_filter=None, embed_fn=None):
    """Convenience: build/refresh + hybrid search in one call. Returns [] on any failure."""
    try:
        idx = get_index(root, embed_fn=embed_fn)
        return idx.search(query, k=k, path_filter=path_filter)
    except Exception as e:                                     # noqa: BLE001 — never crash the agent loop
        print("[code_index] search failed:", type(e).__name__, str(e)[:160])
        return []


def repo_map(root, max_files=160, embed_fn=None):
    """A bounded FILE-TREE + per-file symbol summary so the model orients BEFORE grepping (Aider's
    repo-map / Cursor's file tree). Cheap, deterministic, no embeddings. Returns a compact string."""
    try:
        root = os.path.realpath(root)
        files = []
        for ap in _iter_files(root):
            rel = os.path.relpath(ap, root)
            files.append(rel)
            if len(files) >= max_files:
                break
        files.sort()
        # group by top-level dir
        lines = [f"{os.path.basename(root)}/  ({len(files)} files)"]
        cur_dir = None
        for rel in files:
            d = os.path.dirname(rel)
            if d != cur_dir:
                if d:
                    lines.append(f"  {d}/")
                cur_dir = d
            lines.append(f"    {os.path.basename(rel)}")
        return "\n".join(lines[:400])
    except Exception as e:                                     # noqa: BLE001
        print("[code_index] repo_map failed:", str(e)[:120])
        return f"(could not map {root})"
