# embedder.py — Shared 768-d EmbeddingGemma singleton for the entire brain pipeline

**`brain/embedder.py`** · Write-path core infrastructure · ~76 lines · Runs in **system python3** (brain pipeline process — the same process that runs all write-path stages and the read-path investigator)

---

## What it is

`embedder.py` is the single, shared embedding model instance for the entire Atmos brain. It wraps Google's EmbeddingGemma-308M (a 768-dimensional sentence-transformers model) behind a thread-safe lazy singleton, so every write-path stage (§1.4 semantic dedup, §2 embed, §2.ER entity resolution) and every read-path stage (query embedding at R2/R3 scope, R4 PPR recall, R5 node-jury scoring, R8.5 evidence agent) all operate in the same 768-d vector space. There is exactly one model load, one GPU context, and one cosine geometry across the entire system — the architectural choice that makes cross-integration similarity measurement meaningful and reproducible.

---

## Where it sits

**Upstream (callers):**

| Stage / Module | What it uses embedder for |
|---|---|
| `brain/stage1_semantic.py` | Embed deduplicated text rows for §1.4 semantic dedup (cosine ≥ 0.85 → duplicate) |
| `brain/stage2_embed.py` | Embed every `signal_clean` record (raw text or enriched `embed_text` for structured signals) → stored 768-d vector in `signal_clean.embedding` |
| `brain/stage2_er.py` | Embed entity mention pairs for ER cosine blocking (embed strategy, threshold 0.88) |
| `brain/stage4_topics.py` | Embed keyword phrases for umbrella-level topic hierarchy construction |
| `brain/embed_nodes.py` | Embed KG node labels/facts for the graph node store |
| `brain/read/scope.py` | Embed the query text and sub-question texts at R2/R3 scope to find entry topics and anchor signals |
| `brain/read/ppr.py` | Embed hint phrases at R4 PPR recall for cosine-ranked expansion hints |
| `brain/read/events.py` | Embed context strings for event-scope relevance scoring (R5.5 + intelligent scan) |
| `brain/read/tools.py` | Embed query strings for read-path graph search tools |
| `brain/read/lookup_tools.py` | Embed semantic-query strings for the lookup-route search |
| `brain/read/agent.py` | Embed queries inside the R8.5 evidence agent tool loop |
| `brain/read/investigate_all.py` | Embed the raw query string for integration-detection and PCST entry at R3 |

**Downstream (outputs used by):**
- `signal_clean.embedding` — the stored vector in ArcadeDB, consumed by PPR, R5 cosine scoring, topic geometry population, and all read-path semantic lookups
- `signal_clean.embed_text` — receipt for what was actually embedded (raw text or enriched template), surfaced in the graph node-detail panel and data-flow walkthrough
- In-memory numpy arrays returned directly to callers for cosine computation; nothing is persisted by embedder.py itself

**Does NOT call:** ArcadeDB, any LLM API, or any other brain module. It is a pure model wrapper.

---

## Code walkthrough

### Module-level state (lines 9–16)

```python
_model = None
_lock = threading.Lock()
```

Two module globals: `_model` holds the loaded `SentenceTransformer` object (or `None` before first use) and `_lock` is a `threading.Lock` that guards the one-time initialization. The lock ensures that under concurrent access (e.g. the read-path running jury scoring in multiple threads) the model is constructed exactly once and never in a torn state.

---

### `_resolve_device(dev)` (lines 19–30)

```python
def _resolve_device(dev):
    if dev and dev != "auto":
        return dev
    try:
        import torch
        if torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
    except Exception:
        pass
    return "cpu"
```

**Purpose:** Translate `config.EMBED_DEVICE` (defaulting to the string `"auto"`) into a concrete PyTorch device string at model load time.

**Algorithm:**
1. If the caller passed an explicit non-`"auto"` device string, return it unchanged (allows pinning to `cpu` or a specific `cuda:0`).
2. Otherwise probe for Apple Silicon MPS via `torch.backends.mps.is_available()` — this is the primary acceleration target on the M4 MacBook running the system. MPS delivers approximately 2× CPU throughput for EmbeddingGemma inference and has been verified to produce numerically identical embeddings (cosine similarity 1.0 between MPS and CPU outputs, verified in production).
3. Fall back to CUDA if available.
4. Fall back to CPU if neither accelerator is present.
5. The entire probe is wrapped in a bare `except Exception` so a missing or non-functional `torch` installation degrades gracefully to CPU rather than crashing at import time.

**Config knob:** `BRAIN_EMBED_DEVICE` env var → `config.EMBED_DEVICE` (default `"auto"`).

---

### `get_model()` (lines 33–55)

```python
def get_model():
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                ...
                _model = SentenceTransformer(config.EMBED_MODEL, device=_resolve_device(config.EMBED_DEVICE))
    return _model
```

**Purpose:** Load the EmbeddingGemma model lazily (on first call) and return the singleton. Subsequent calls are lock-free reads of `_model` (the outer `if _model is None` check is unguarded — safe because Python's GIL makes a reference read atomic; the lock only protects the construction path).

**Double-checked locking:** The classic double-check pattern (`if None` → acquire lock → `if None` again → construct) ensures exactly one construction even when multiple threads race on the very first call.

**Model identity:** `config.EMBED_MODEL` defaults to `"google/embeddinggemma-300m"` — this is a gated Hugging Face model (license must be accepted and `huggingface-cli login` run before the weights can be downloaded). The error message in the `except` branch is explicit about this:

```python
raise RuntimeError(
    f"Could not load embedding model '{config.EMBED_MODEL}'. "
    f"If it is a gated model (EmbeddingGemma), accept the license on "
    f"HuggingFace and run `huggingface-cli login`."
)
```

Two separate exception classes are caught and re-raised with descriptive messages:
- `ImportError` from `import sentence_transformers` (library not installed)
- Any `Exception` from `SentenceTransformer(...)` itself (missing weights, bad token, device error)

This means a misconfigured environment fails with a clear human-readable message, not a cryptic stack trace.

**Config knobs:**
- `BRAIN_EMBED_MODEL` → `config.EMBED_MODEL` (default `"google/embeddinggemma-300m"`)
- `BRAIN_EMBED_DEVICE` → `config.EMBED_DEVICE` (default `"auto"`)

---

### `embed(texts, prompt_name=None, batch_size=None)` (lines 58–76)

```python
def embed(texts, prompt_name=None, batch_size=None):
    """Return L2-normalized float32 embeddings as a numpy array [len(texts), dim]."""
    if not texts:
        return np.zeros((0, config.EMBED_DIM), dtype="float32")
    model = get_model()
    kwargs = {
        "normalize_embeddings": True,
        "batch_size": batch_size or config.EMBED_BATCH,
        "convert_to_numpy": True,
        "show_progress_bar": False,
    }
    prompt = prompt_name if prompt_name is not None else config.EMBED_PROMPT
    if prompt:
        try:
            return model.encode(texts, prompt_name=prompt, **kwargs).astype("float32")
        except (ValueError, KeyError):
            pass
    return model.encode(texts, **kwargs).astype("float32")
```

**Purpose:** The single public encode entry point. All callers in the system go through this function — there is no direct `model.encode()` call anywhere outside this module.

**Empty-list guard (line 60–61):** If `texts` is empty, returns a correctly-shaped zero-matrix `(0, EMBED_DIM)` immediately, without touching the model. This prevents downstream numpy operations from crashing on empty inputs (e.g. when a dedup batch has no new signals).

**Fixed encoding kwargs:**
- `normalize_embeddings=True` — this is the critical normalization choice. L2-normalization means cosine similarity equals dot product: `cosine(a, b) = dot(a/|a|, b/|b|) = a·b` when both vectors are unit-norm. This enables the entire similarity layer (dedup, ER, PPR scoring, R5 jury gate, topic geometry) to use bare numpy dot products rather than the more expensive `cosine_similarity` formula, keeping bulk operations fast.
- `convert_to_numpy=True` — returns `np.ndarray` directly; callers never handle PyTorch tensors.
- `show_progress_bar=False` — suppresses tqdm output in pipeline runs (progress is managed by each stage's own logging).
- `batch_size`: defaults to `config.EMBED_BATCH` (64), overridable per call.

**Prompt selection:** EmbeddingGemma supports named prompts defined in its config (e.g. `"Classification"`, `"Clustering"`). The `"Classification"` prompt was measured to produce the cleanest separation on real Atmos data:

> same-meaning signals: ~0.84 cosine vs different-meaning: ~0.47  
> no-prompt baseline: ~0.73 / 0.38  
> `"Clustering"` prompt: compresses the distribution upward (less separation)

`config.EMBED_PROMPT` defaults to `"Classification"`. The `prompt_name` parameter allows per-call override (e.g. to use no prompt for a specific stage). The fallback path (`except (ValueError, KeyError)`) silently degrades to default encoding when the model does not define the requested prompt name — this makes the code compatible with swap-in 768-d models that lack EmbeddingGemma's named-prompt support.

**Return type:** `np.ndarray` of shape `(len(texts), EMBED_DIM)`, dtype `float32`. `EMBED_DIM` defaults to 768 (`BRAIN_EMBED_DIM` env knob).

**Config knobs:**
- `BRAIN_EMBED_PROMPT` → `config.EMBED_PROMPT` (default `"Classification"`, or `None` to disable)
- `BRAIN_EMBED_BATCH` → `config.EMBED_BATCH` (default `64`)
- `BRAIN_EMBED_DIM` → `config.EMBED_DIM` (default `768`)

---

## Data in → Data out

| Caller context | Input to `embed()` | Output used as |
|---|---|---|
| `stage1_semantic.py` | List of `normalized_text` strings from `signal_clean` | Cosine matrix for §1.4 duplicate detection (threshold 0.85) |
| `stage2_embed.py` | List of `normalized_text` or `embed_text` (enriched structured signals) | Written to `signal_clean.embedding` (768-d float32 blob) in ArcadeDB |
| `stage2_er.py` | Mention-text pairs for entity-type embed-strategy | Cosine ≥ 0.88 → merge to same canonical entity node |
| `stage4_topics.py` | c-TF-IDF keyword phrases for umbrella hierarchy construction | Centroid vectors for complete-linkage merge at cosine ≥ 0.55 |
| `read/scope.py` | Query text and sub-question strings | Cosine against stored topic centroids to find entry topics (R2/R3) |
| `read/ppr.py` | Frontier hint phrases | Cosine against node vectors for PPR expansion weighting |
| `read/events.py` | Context strings for event-scope resolution | Cosine against event-stream signal embeddings for relevance scoring |
| `read/investigate_all.py` | Raw query string | Query vector for integration detection + PCST entry |

All outputs are `np.ndarray[float32]` of shape `(N, 768)`. The stored form in ArcadeDB (`signal_clean.embedding`) is a base64-encoded or JSON blob depending on the ArcadeDB write path in `stage2_embed.py`.

---

## The moat

**One vector space eliminates the cross-integration blindness problem.** A Jira comment saying "checkout failing" and a Stripe charge with `status=failed` and a Sentry error tagged `checkout-service` are three signals from three tools with zero vocabulary overlap in their raw representations. The only reason they can meet in the same topic, score similarly against a "why are checkouts failing?" query, and be linked by ER into a shared entity node is that all three were embedded by the same model instance into the same 768-d geometry. A system that uses different embedding models per tool (or per stage) loses this shared geometry: the Jira vector and the Stripe vector live in different spaces, cosine between them is meaningless, and cross-integration clustering is noise.

**Lazy singleton prevents double-loading a ~1 GB model.** EmbeddingGemma-308M is a gated ~1 GB download. If every write-path stage loaded its own copy, a full pipeline run on a 16 GB MacBook would exhaust RAM before the first KG write. The module-level singleton means the model occupies memory once across all 15 pipeline stages, all read-path R-stages, and all concurrent read-path investigations.

**L2 normalization makes cosine equal to dot product everywhere.** Every threshold in the system (0.85 semantic dedup, 0.88 ER merge, 0.55 topic geometry floor, 0.45 R5 jury ML gate) is calibrated cosine similarity. Because `embed()` always L2-normalizes, callers can use `np.dot(a, b)` or `a @ B.T` instead of the full cosine formula — this is roughly 2× faster on large batch operations (no per-pair magnitude division) and produces bit-identical results. It also means thresholds are portable across stages: 0.55 means the same thing in topic geometry as it does in R5 jury scoring.

**`"Classification"` prompt is not a default — it was measured.** The choice to use `prompt_name="Classification"` was validated empirically on real Atmos signals: same-meaning text pairs reach ~0.84 cosine under `Classification` vs ~0.73 under no-prompt. The 0.11-point improvement in separation is the difference between a clean same/different dedup gate and a noisy one. The fallback to default encoding when the prompt is absent ensures the code does not hard-depend on EmbeddingGemma specifically — a 768-d replacement model can be swapped in via `BRAIN_EMBED_MODEL` without code changes.

**The cost principle: one cheap encoder on the bulk, LLMs on the hard 5%.** Every cosine-based gate in the pipeline (dedup, ER blocking, topic geometry floor, R5 jury pre-filter, query-time scope) runs as pure numpy on precomputed float32 vectors — near-zero marginal cost per query. The LLM (gpt-oss-120b) touches only the ambiguous ER pairs, topic naming, and the final investigative reasoning. This separation is only possible because `embedder.py` provides a stable, high-quality vector representation for all structured + unstructured signals across all 18 integrations.

**Reproducibility.** The same text encoded by the same model on the same device produces bit-identical vectors. Combined with L2 normalization, this means every cosine threshold in the pipeline produces the same pass/fail decision run-to-run on identical data — a prerequisite for the determinism guarantees the system audits for (jury survivors, topic membership, dedup results).

---

## Website angle

- **"One shared brain, not 18 siloed indexes."** Atmos embeds signals from every connected tool — Jira issues, Stripe charges, Sentry errors, Slack messages — into a single 768-dimensional space. That shared geometry is what makes "why are checkouts failing?" surface the relevant Stripe charge, the Jira ticket, and the Sentry stack trace in one answer, even though none of those records share a keyword.

- **"Zero marginal cost per query on the similarity layer."** The cosine math that drives deduplication, entity resolution, topic clustering, and investigation scoping runs as pure numpy on precomputed float32 vectors. The expensive LLM never touches a signal that geometry can already classify. Proof point: a full 15-stage pipeline run over 3,555 signals uses the LLM only on ambiguous entity-resolution pairs and topic naming — the bulk vector work is free.

- **"Measured, not guessed."** The `"Classification"` prompt choice, the 0.85 dedup threshold, the 0.55 topic floor — every threshold was validated on real Atmos data, not copied from a paper. The module docstring records the measured separation (0.84 same-meaning, 0.47 different-meaning) so the claim is auditable.
