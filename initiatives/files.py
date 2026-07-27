"""initiatives.files — per-initiative attached files, stored as NOTION-LIKE PAGES (not raw bytes).

A file the user attaches to an initiative is extracted to text (PP-OCRv5 / Kreuzberg, in the server),
parsed into a list of structured BLOCKS (headings / paragraphs / lists / tables / code / quote / divider
— the "page" Notion renders), and stored in ArcadeDB. The raw file bytes are NEVER persisted — only the
rendered page + metadata + the LLM's freshness verdict + whatever initiative update it triggered.

Per-workspace isolation via the same auth.context contextvar the initiatives store uses (we reuse its
low-level arcade helper). ArcadeDB DOCUMENT type `initiative_files` (no index — small per initiative).
"""
import os
import re
import uuid

from .store import _arcade, _active_db, _active_workspace_id, _now, ensure_schema as _ensure_init_schema, ARCADE_DB  # noqa: F401

_TYPE = "initiative_files"
_ready = set()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    try:
        _arcade(f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS", None, target, kind="command")
        _ready.add(target)
    except Exception as e:  # pragma: no cover
        print("[initiative_files] ensure_schema failed:", e)
        return target
    # This type had NO indexes, so every `WHERE initiative_id=:iid` (the signal list, read on every
    # Identify/Validate/Decide open) and every `WHERE id=:id` was a full type scan. It is also the
    # highest-churn table here — one row per attached signal — so it is the one that grows.
    #
    # ArcadeDB will not index an undeclared property and this type is schemaless (INSERT CONTENT),
    # so each column is declared first; declaring one property leaves the rest schemaless.
    # NOTUNIQUE on both: `initiative_id` is genuinely many-to-one, and `id` is left non-unique for
    # the same reason as `initiatives.id` — a UNIQUE index would turn a pre-existing duplicate into
    # a hard failure on a path that runs before every write.
    #
    # Its own try, so an index failure cannot stop the type being marked ready (that would re-run
    # the DDL on every single call).
    try:
        for col in ("initiative_id", "id"):
            _arcade(f"CREATE PROPERTY {_TYPE}.{col} IF NOT EXISTS STRING", None, target, kind="command")
            _arcade(f"CREATE INDEX IF NOT EXISTS ON {_TYPE} ({col}) NOTUNIQUE", None, target,
                    kind="command")
    except Exception as e:  # pragma: no cover
        print("[initiative_files] index unavailable (queries still correct, just slower):", e)
    return target


# ── Markdown / plain text → Notion-like blocks ───────────────────────────────────────────────────────
_MAX_BLOCKS = 4000
# How many signals a cluster's compact DISPLAY list carries. Only `sample` is capped; `signals`
# ships the full set because server-side consumers route evidence from it (see _signal_cluster).
_SAMPLE_CAP = int(os.environ.get("INITIATIVE_CLUSTER_SAMPLE_CAP", "40"))
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_BULLET = re.compile(r"^\s*[-*+]\s+(.*)$")
_NUMBERED = re.compile(r"^\s*\d+[.)]\s+(.*)$")
_QUOTE = re.compile(r"^>\s?(.*)$")
_HR = re.compile(r"^\s*([-*_])\1{2,}\s*$")
_FENCE = re.compile(r"^\s*```(.*)$")
_TABLE_ROW = re.compile(r"^\s*\|(.+)\|\s*$")
_TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{2,}.*$")


def _split_row(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def markdown_to_blocks(text):
    """Parse extracted text/markdown → a Notion-like block list. Robust to PLAIN text (OCR output, no
    markdown): consecutive non-empty lines fold into a paragraph; blank lines break paragraphs. Markdown
    cues (#, -, 1., >, ```, ---, | tables) are recognised when present."""
    blocks = []
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    i, n = 0, len(lines)
    para = []

    def flush_para():
        nonlocal para
        if para:
            joined = " ".join(s.strip() for s in para if s.strip()).strip()
            if joined:
                blocks.append({"type": "paragraph", "text": joined[:4000]})
        para = []

    while i < n and len(blocks) < _MAX_BLOCKS:
        line = lines[i]
        stripped = line.strip()

        # code fence
        m = _FENCE.match(line)
        if m:
            flush_para()
            lang = (m.group(1) or "").strip()
            buf = []
            i += 1
            while i < n and not _FENCE.match(lines[i]):
                buf.append(lines[i])
                i += 1
            i += 1  # consume closing fence
            blocks.append({"type": "code", "language": lang, "text": "\n".join(buf)[:8000]})
            continue

        # markdown table (a row line followed by a separator row)
        if _TABLE_ROW.match(line) and i + 1 < n and _TABLE_SEP.match(lines[i + 1]):
            flush_para()
            header = _split_row(line)
            i += 2  # header + separator
            rows = []
            while i < n and _TABLE_ROW.match(lines[i]):
                rows.append(_split_row(lines[i]))
                i += 1
            blocks.append({"type": "table", "header": header[:12], "rows": [r[:12] for r in rows[:200]]})
            continue

        if not stripped:
            flush_para()
            i += 1
            continue

        if _HR.match(line):
            flush_para()
            blocks.append({"type": "divider"})
            i += 1
            continue

        m = _HEADING.match(line)
        if m:
            flush_para()
            lvl = min(len(m.group(1)), 3)
            blocks.append({"type": f"heading_{lvl}", "text": m.group(2).strip()[:400]})
            i += 1
            continue

        m = _BULLET.match(line)
        if m:
            flush_para()
            blocks.append({"type": "bulleted_list_item", "text": m.group(1).strip()[:2000]})
            i += 1
            continue

        m = _NUMBERED.match(line)
        if m:
            flush_para()
            blocks.append({"type": "numbered_list_item", "text": m.group(1).strip()[:2000]})
            i += 1
            continue

        m = _QUOTE.match(line)
        if m:
            flush_para()
            blocks.append({"type": "quote", "text": m.group(1).strip()[:2000]})
            i += 1
            continue

        para.append(line)
        i += 1

    flush_para()
    if not blocks:
        blocks = [{"type": "paragraph", "text": "(no readable content)"}]
    return blocks[:_MAX_BLOCKS]


def blocks_excerpt(blocks, limit=240):
    """A short plain-text preview from the first text-bearing blocks (for the file list card)."""
    out = []
    for b in blocks or []:
        t = b.get("text") or (" ".join(b.get("header") or []) if b.get("type") == "table" else "")
        if t:
            out.append(t)
        if sum(len(x) for x in out) > limit:
            break
    return (" ".join(out))[:limit].strip()


# ── CRUD ─────────────────────────────────────────────────────────────────────────────────────────────
def _shape(r, full=False):
    out = {
        "id": r.get("id"),
        "initiative_id": r.get("initiative_id"),
        "name": r.get("name") or "",
        "ext": r.get("ext") or "",
        "mime": r.get("mime") or "",
        "engine": r.get("engine") or "",
        "size_bytes": int(r.get("size_bytes") or 0),
        "chars": int(r.get("chars") or 0),
        "block_count": int(r.get("block_count") or 0),
        "excerpt": r.get("excerpt") or "",
        "freshness": r.get("freshness") if isinstance(r.get("freshness"), dict) else {},
        "applied": r.get("applied") if isinstance(r.get("applied"), dict) else {},
        "visibility": r.get("visibility") or "workspace",
        "audience": r.get("audience") if isinstance(r.get("audience"), list) else [],
        "kind": r.get("kind") or "file",
        "source_page_id": r.get("source_page_id") or "",
        "source_page_rev": int(r.get("source_page_rev") or 0),
        # who attached this — set for live-chat initiative tags (the tagger); None for uploads / meeting transcripts
        "by": r.get("tagged_by") if isinstance(r.get("tagged_by"), dict) else None,
        # the GLM correlation verdict for this signal vs the initiative + its hypotheses (Validate → Evidence):
        # {correlated, score(0-10), why, cosine, model, fits_hypothesis, evidence_direction, new_hypothesis_id,
        #  hypothesis_impact, applied}. {} until the correlation pass runs (uploads/old signals stay {}).
        "correlation": r.get("correlation") if isinstance(r.get("correlation"), dict) else {},
        # PM override: an UNcorrelated signal force-marked as evidence ({by:{...}, at, undo?}). None = not marked.
        # Kept as the OPEN WIRE the Decide section consumes later (a hand-asserted piece of evidence).
        "marked_evidence": r.get("marked_evidence") if isinstance(r.get("marked_evidence"), dict) else None,
        # Decide intake: cheap-LLM classification of this signal as a solution vs not + dedup count + where it
        # attached in Decide. {is_solution, statement, kind, count, hash, dupe_of, attached_solution, relation,
        # worth, how, applied}. {} until the Decide intake runs.
        "solution_meta": r.get("solution_meta") if isinstance(r.get("solution_meta"), dict) else {},
        "created_at": r.get("created_at"),
    }
    if full:
        out["blocks"] = r.get("blocks") if isinstance(r.get("blocks"), list) else []
    return out


def create_file(initiative_id, payload, target=None):
    """Persist an attached file as a Notion-like page. payload = {name, ext, mime, engine, size_bytes,
    chars, blocks, excerpt, freshness, applied}. Returns the lean shape (no blocks)."""
    target = ensure_schema(target)
    blocks = payload.get("blocks") if isinstance(payload.get("blocks"), list) else []
    doc = {
        "id": f"if_{uuid.uuid4().hex[:12]}",
        "initiative_id": initiative_id,
        "workspace_id": _active_workspace_id(),
        "name": (payload.get("name") or "attachment")[:200],
        "ext": (payload.get("ext") or "")[:16],
        "mime": (payload.get("mime") or "")[:120],
        "engine": (payload.get("engine") or "")[:24],
        "size_bytes": int(payload.get("size_bytes") or 0),
        "chars": int(payload.get("chars") or 0),
        "block_count": len(blocks),
        "blocks": blocks,
        "excerpt": (payload.get("excerpt") or blocks_excerpt(blocks))[:240],
        "freshness": payload.get("freshness") if isinstance(payload.get("freshness"), dict) else {},
        "applied": payload.get("applied") if isinstance(payload.get("applied"), dict) else {},
        # row-level visibility: 'workspace' (default, everyone) or 'restricted' (only `audience` user-ids —
        # used for meeting transcripts, which are private to the meeting's attendees)
        "visibility": payload.get("visibility") if payload.get("visibility") in ("workspace", "restricted") else "workspace",
        "audience": [str(x) for x in payload.get("audience")][:200] if isinstance(payload.get("audience"), list) else [],
        "kind": (payload.get("kind") or "file")[:24],   # file | transcript | chat
        # Durable provenance for a Page-originated signal.  It supports an
        # auditable source link and lets the write path distinguish a page snapshot
        # from an uploaded file without relying on the visible name.
        "source_page_id": (payload.get("source_page_id") or payload.get("page_id") or "")[:120],
        "source_page_rev": int(payload.get("source_page_rev") or 0),
        # the tagger (live-chat initiative tag): {id,name,email,initials}. Stored as `tagged_by` (NOT `by`,
        # which is a SQL reserved word that misparses in a column projection). None for uploads/transcripts.
        "tagged_by": (payload.get("by") or payload.get("tagged_by")) if isinstance(payload.get("by") or payload.get("tagged_by"), dict) else None,
        # the GLM correlation verdict (set by the ingest correlation pass; {} = not yet correlated) + the
        # PM mark-as-evidence override (None = not marked). Both are mutated later via set_correlation/mark_evidence.
        "correlation": payload.get("correlation") if isinstance(payload.get("correlation"), dict) else {},
        "marked_evidence": payload.get("marked_evidence") if isinstance(payload.get("marked_evidence"), dict) else None,
        "solution_meta": payload.get("solution_meta") if isinstance(payload.get("solution_meta"), dict) else {},
        "created_at": _now(),
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    _register_in_storage(doc, target)
    return _shape(doc)


def _register_in_storage(doc, target):
    """Mirror an initiative file into the central Storage registry (metadata only). A meeting transcript
    (kind='transcript') lands in Recordings; a live-chat tag (kind='chat') in Chat attachments; an
    ordinary upload in Initiatives. Best-effort — never breaks the upload."""
    try:
        from storage import store as _sstore
    except Exception:
        return
    try:
        k = (doc.get("kind") or "file")
        source = {"transcript": "recording", "chat": "chat"}.get(k, "initiative")
        _sstore.register(
            doc.get("name") or "attachment",
            source=source, source_id=doc.get("id"),
            size_bytes=int(doc.get("size_bytes") or 0),
            mime=doc.get("mime") or "",
            content_ref=f"initiative_file:{doc.get('initiative_id')}:{doc.get('id')}",
            preview=doc.get("excerpt") or "",
            db=target,
            meta={"initiative_id": doc.get("initiative_id"), "engine": doc.get("engine"),
                  "chars": doc.get("chars"), "kind": k},
        )
    except Exception as e:
        print("[initiatives] storage register failed:", e)


# project only the lean-shape columns (NOT the multi-MB `blocks` payload) + cap — list_files runs on every
# initiative-detail load; the full page bytes are fetched on demand via get_file.
_LIST_COLS = ("id, initiative_id, name, ext, mime, engine, size_bytes, chars, block_count, excerpt, "
              "freshness, applied, visibility, audience, kind, tagged_by, correlation, marked_evidence, "
              "solution_meta, source_page_id, source_page_rev, created_at")


def list_files(initiative_id, target=None):
    target = ensure_schema(target)
    cap = int(os.environ.get("INITIATIVE_FILES_LIST_CAP", "1000"))
    try:
        rows = _arcade(f"SELECT {_LIST_COLS} FROM {_TYPE} WHERE initiative_id=:iid ORDER BY created_at DESC LIMIT {cap}",
                       {"iid": initiative_id}, target)
        return [_shape(r) for r in rows]
    except Exception as e:
        print("[initiative_files] list failed:", e)
        return []


# ── evidence signal clusters (meeting transcripts + live-chat initiative-tag signals → 2 clusters) ─────
# Every meeting transcript AND every live-chat initiative-tag attached to an initiative is ONE signal. The
# AI judges each as RELATED to the initiative or not; related → the "Related signals" cluster, the rest →
# "Unrelated signals". 1 transcript = 1 signal, 1 chat tag = 1 signal. Built at READ time from
# initiative_files (no separate store, no backfill), so it stays in sync as transcripts/tags arrive. Each
# signal carries its source (transcript | chat) + the tagger, so both kinds live in the same two buckets.
def _signal_source(f):
    """transcript | chat | '' — keyed ONLY on the structured markers the routers set (NOT a name substring,
    which would false-positive any uploaded file literally named '...transcript...')."""
    k = (f.get("kind") or "").lower()
    e = (f.get("engine") or "").lower()
    if k == "chat" or e == "chat":
        return "chat"
    if k == "transcript" or e == "meeting":
        return "transcript"
    if k == "page" or e == "page":                   # a tagged Page is an appended signal too (📄/📃)
        return "page"
    if k == "file":                                  # uploaded files are appended signals too (📄)
        return "file"
    return ""


def _clean_signal_title(name, source):
    n = (name or "").strip()
    for p in ("Transcript — ", "Transcript - ", "Transcript: ", "Transcript ", "Chat — ", "Chat - ", "Chat: ",
              "Page — ", "Page - ", "Page: "):
        if n.startswith(p):
            n = n[len(p):].strip()
            break
    _default = {"chat": "Chat message", "page": "Page", "file": "File"}.get(source, "Meeting transcript")
    return (n or _default)[:120]


def _signal_cluster(title, sigs, related):
    # related → highest relation-score first (then newest); unrelated → newest first.
    if related:
        sigs = sorted(sigs, key=lambda s: (s.get("relation_score") if isinstance(s.get("relation_score"), (int, float)) else -1,
                                           s.get("time") or ""), reverse=True)
    else:
        sigs = sorted(sigs, key=lambda s: s.get("time") or "", reverse=True)
    scored = [s.get("relation_score") for s in sigs if isinstance(s.get("relation_score"), (int, float))]
    return {
        "title": title, "kind": "signal", "related": bool(related),
        "count": len(sigs), "ids_total": len(sigs), "ids_capped": len(sigs) > 40,
        "transcripts": sum(1 for s in sigs if s.get("source") == "transcript"),
        "chats": sum(1 for s in sigs if s.get("source") == "chat"),
        "files": sum(1 for s in sigs if s.get("source") == "file"),
        "pages": sum(1 for s in sigs if s.get("source") == "page"),
        "marked": sum(1 for s in sigs if s.get("marked")),
        # solution/task vs statement split (Identify's Post-initiative view), computed from the FULL
        # (uncapped) sigs list so the count is exact even when sample/signals below is capped at 40.
        "solution_count": sum(1 for s in sigs if s.get("is_solution")),
        "statement_count": sum(1 for s in sigs if s.get("solution_kind") == "statement"),
        "noise_count": sum(1 for s in sigs if s.get("solution_kind") == "yapping"),
        "avg_score": round(sum(scored) / len(scored), 1) if scored else None,
        # `sample` stays capped — it is what a compact UI list renders.
        # `signals` is now the FULL set, because it is not a display list: the server-side
        # consumers read it to route evidence (_enrich_hypothesis_statement_evidence projects
        # post-initiative evidence onto hypothesis cards, and the Decide review queue reads it
        # too). Capping it at 40 meant that past the 40th signal, evidence silently stopped
        # reaching Validate and Decide while the COUNTS above — computed from the full list —
        # kept saying it was there. The counts and the rows disagreed, which is the worst of both.
        "source_mix": [], "sample": sigs[:_SAMPLE_CAP], "signals": sigs,
    }


def signal_clusters(initiative_id, viewer_id=None, target=None):
    """The two evidence-signal clusters (Related / Unrelated) for an initiative, built from its attached
    meeting transcripts AND live-chat initiative-tag signals. 1 transcript = 1 signal, 1 chat tag = 1
    signal; split by the AI's relevance judgement. A restricted (attendee-only) transcript is shown ONLY
    to a confirmed attendee — fail CLOSED (an empty viewer or empty audience hides it). Returns 0–2
    cluster dicts (only non-empty ones)."""
    files = list_files(initiative_id, target=target)
    vid = str(viewer_id or "")
    # id → source map, so a dupe is only HIDDEN when its anchor still exists AND is the SAME source. A dupe whose
    # anchor was DELETED (orphan) or is a DIFFERENT source (a page wrongly folded into a chat — the bug that made
    # on-topic tagged pages vanish) is surfaced as its own row instead of disappearing.
    _src_by_id = {g.get("id"): _signal_source(g) for g in files}
    related, unrelated = [], []
    for f in files:
        source = _signal_source(f)
        if not source:
            continue
        if f.get("visibility") == "restricted":          # attendee-only — mirror _file_visible (fail closed)
            if vid not in [str(x) for x in (f.get("audience") or [])]:
                continue
        fr = f.get("freshness") if isinstance(f.get("freshness"), dict) else {}
        ap = f.get("applied") if isinstance(f.get("applied"), dict) else {}
        cor = f.get("correlation") if isinstance(f.get("correlation"), dict) else {}
        marked = f.get("marked_evidence") if isinstance(f.get("marked_evidence"), dict) else None
        sm = f.get("solution_meta") if isinstance(f.get("solution_meta"), dict) else {}
        _anchor = sm.get("dupe_of")
        if _anchor and _anchor in _src_by_id and _src_by_id.get(_anchor) == source:
            continue   # genuine SAME-source duplicate with a live anchor → fold (count carried on the original)
        # SELF-HEAL an INVALID cross-source/orphan dupe. Dedup is source-SCOPED: a signal may only fold into a
        # duplicate of its OWN source. If it reached here still carrying a `dupe_of`, its anchor is a DIFFERENT
        # source (e.g. an uploaded FILE wrongly marked dupe_of a PAGE) or was deleted — an invalid fold that must
        # NOT hide the signal or strip its label (the bug where a tagged file/transcript vanished from the cluster
        # after a few minutes and lost its hypothesis/solution mapping). Surface it on its OWN merits, taking the
        # solution/statement kind from its real correlation verdict instead of the borrowed "dupe" label.
        _bad_dupe = bool(sm.get("dupe_of"))
        if _bad_dupe:
            _ck = str(cor.get("kind") or "").lower()
            is_sol_eff = (_ck == "solution")
            kind_eff = "solution" if is_sol_eff else ("yapping" if (_ck == "noise" or cor.get("noise")) else "statement")
            stmt_eff = (cor.get("target_label") or "")[:600] if is_sol_eff else ""
            done_eff = True
        else:
            is_sol_eff = bool(sm.get("is_solution"))
            kind_eff = (sm.get("kind") or "") if sm.get("applied") else ""
            stmt_eff = (sm.get("statement") or "")[:600] if sm.get("applied") else ""
            done_eff = bool(sm.get("applied"))
        # SINGLE SOURCE OF TRUTH: a PM mark-as-evidence (marked_evidence) forces RELATED *while marked*; else the
        # stored DETERMINISTIC cosine verdict (correlation.correlated) decides — same text always gives the same
        # bucket. Freshness no longer decides the bucket (it only nudges initiative confidence). An un-scored
        # signal (legacy / mid-ingest) is assumed related until the one-time backfill scores it deterministically.
        # SELF-HEAL: a force-mark only EVER appears on an UNCORRELATED signal, so `pm_marked` means its stored
        # `correlated` may be a leftover forced=True. Such a signal counts as related ONLY while currently marked
        # — once the mark is removed it must fall back to its real (uncorrelated) bucket, never via the forced
        # flag. This sends a marked-then-unmarked signal back to "No correlation" even if an older unmark left
        # correlated=True behind (the bug the PM hit).
        if marked:
            is_rel = True
        elif "correlated" in cor:
            is_rel = bool(cor.get("correlated")) and not cor.get("pm_marked")
        else:
            is_rel = True
        sig = {
            "id": f.get("id"),
            "source": source,                            # 'transcript' | 'chat'
            "label": _clean_signal_title(f.get("name"), source),
            "time": f.get("created_at") or "",
            "summary": (cor.get("why") or fr.get("summary") or f.get("excerpt") or "")[:240],
            "updated": bool(ap.get("updated")),
            "chars": int(f.get("chars") or 0),
            "by": f.get("by") if isinstance(f.get("by"), dict) else None,
            # Validate → Evidence enrichment (the Identify "Captured signals" view ignores these harmlessly):
            "relation_score": cor.get("score") if isinstance(cor.get("score"), (int, float)) else None,
            "why": (cor.get("why") or "")[:300],
            "hypothesis_impact": (cor.get("hypothesis_impact") or "")[:160],
            "post_evidence": cor.get("post_evidence") if isinstance(cor.get("post_evidence"), dict) else {},
            "evidence_direction": cor.get("evidence_direction") or "",
            "fits_hypothesis": cor.get("fits_hypothesis") or None,
            "target_hid": cor.get("target_hid") or None,         # precomputed at ingest (no read-time enrichment)
            "target_label": cor.get("target_label") or None,
            "correlated": (bool(cor.get("correlated")) if "correlated" in cor else None),
            "correlation_done": ("correlated" in cor),
            "marked": bool(marked),
            "marked_by": (marked or {}).get("by") if isinstance((marked or {}).get("by"), dict) else None,
            # Decide intake classification (for the records-table "Solution?" column). solution_done=False →
            # not yet classified (shows "scoring…"); else is_solution + the kind (solution/statement/yapping/dupe).
            "is_solution": is_sol_eff,
            "solution_kind": kind_eff,
            # The normalized intervention is deliberately separate from the chat
            # title.  Decide uses it to match a later proposal against an existing
            # investigation-born solution; thread/reply wording must never choose
            # that target.
            "solution_statement": stmt_eff,
            "solution_done": done_eff,
            # An accepted post-creation proposal keeps an explicit review receipt on
            # the originating signal.  This lets Decide show "task created" after a
            # reload instead of presenting the same proposal as perpetually pending.
            # It is workflow state only — never evidence or a confidence input.
            "solution_review": sm.get("review") if isinstance(sm.get("review"), dict) else {},
            # how many identical signals are folded into this one (1 = unique; >1 = N duplicates raised the count)
            "dupe_count": max(1, int(sm.get("count") or 1)),
        }
        (related if is_rel else unrelated).append(sig)
    out = []
    if related:
        out.append(_signal_cluster("Related signals", related, True))
    if unrelated:
        out.append(_signal_cluster("Unrelated signals", unrelated, False))
    return out


def get_file(initiative_id, fid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:fid AND initiative_id=:iid LIMIT 1",
                       {"fid": fid, "iid": initiative_id}, target)
        return _shape(rows[0], full=True) if rows else None
    except Exception as e:
        print("[initiative_files] get failed:", e)
        return None


def delete_file(initiative_id, fid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:fid AND initiative_id=:iid",
                {"fid": fid, "iid": initiative_id}, target, kind="command")
        return True
    except Exception as e:
        print("[initiative_files] delete failed:", e)
        return False



# ── correlation verdict + PM mark-as-evidence (Validate → Evidence) ───────────────────────────────────
def set_correlation(initiative_id, fid, correlation, target=None):
    """Persist the GLM correlation verdict on a signal file. `correlation` = a dict (see _shape). Stored
    natively as a MAP via a single-field SET with a neutral param. Returns the fresh file shape or None."""
    target = ensure_schema(target)
    if not isinstance(correlation, dict):
        return None
    try:
        _arcade(f"UPDATE {_TYPE} SET correlation=:pcor WHERE id=:fid AND initiative_id=:iid",
                {"pcor": correlation, "fid": fid, "iid": initiative_id}, target, kind="command")
    except Exception as e:
        print("[initiative_files] set_correlation failed:", e)
        return None
    return get_file(initiative_id, fid, target=target)


def set_solution_meta(initiative_id, fid, meta, target=None):
    """Persist the Decide-intake classification/dedup metadata on a signal file (mirror of set_correlation).
    meta = {is_solution, statement, kind, count, hash, dupe_of, attached_solution, relation, worth, how,
    applied}. Stored natively as a MAP via a single-field SET with a neutral param. Returns the file or None."""
    target = ensure_schema(target)
    if not isinstance(meta, dict):
        return None
    try:
        _arcade(f"UPDATE {_TYPE} SET solution_meta=:psm WHERE id=:fid AND initiative_id=:iid",
                {"psm": meta, "fid": fid, "iid": initiative_id}, target, kind="command")
    except Exception as e:
        print("[initiative_files] set_solution_meta failed:", e)
        return None
    return get_file(initiative_id, fid, target=target)


def bump_solution_count(initiative_id, fid, n=1, target=None):
    """Increment the dedup count on a signal's solution_meta (a near-identical repeat folded into this one).
    Returns the new count (or None on miss)."""
    target = ensure_schema(target)
    f = get_file(initiative_id, fid, target=target)
    if not f:
        return None
    meta = f.get("solution_meta") if isinstance(f.get("solution_meta"), dict) else {}
    meta["count"] = int(meta.get("count") or 1) + int(n)
    try:
        _arcade(f"UPDATE {_TYPE} SET solution_meta=:psm WHERE id=:fid AND initiative_id=:iid",
                {"psm": meta, "fid": fid, "iid": initiative_id}, target, kind="command")
    except Exception as e:
        print("[initiative_files] bump_solution_count failed:", e)
        return None
    return meta["count"]


def mark_evidence(initiative_id, fid, by=None, target=None):
    """PM override: force-mark an (un)correlated signal AS evidence. Writes `marked_evidence`={by,at} — the
    OPEN WIRE the Decide section reads later. Returns the fresh file shape or None."""
    target = ensure_schema(target)
    payload = {"by": by if isinstance(by, dict) else None, "at": _now()}
    try:
        _arcade(f"UPDATE {_TYPE} SET marked_evidence=:pme WHERE id=:fid AND initiative_id=:iid",
                {"pme": payload, "fid": fid, "iid": initiative_id}, target, kind="command")
    except Exception as e:
        print("[initiative_files] mark_evidence failed:", e)
        return None
    return get_file(initiative_id, fid, target=target)


def unmark_evidence(initiative_id, fid, target=None):
    """Undo a PM mark-as-evidence (sets marked_evidence=null). Returns the fresh file shape or None."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_TYPE} SET marked_evidence=:pme WHERE id=:fid AND initiative_id=:iid",
                {"pme": None, "fid": fid, "iid": initiative_id}, target, kind="command")
    except Exception as e:
        print("[initiative_files] unmark_evidence failed:", e)
        return None
    return get_file(initiative_id, fid, target=target)
