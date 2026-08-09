"""Turn a stretch of chat into PROPOSED initiatives — the split, the match, and the card.

THE PROBLEM THIS SOLVES
"Make an initiative from what we discussed" has no answer when six things were discussed. There are
only three ways to resolve it and two are bad: guess one topic (wrong most of the time), or make one
initiative holding all six (that is a transcript, not an initiative). The third is to split it, match
each part against what already exists, and let a human tick boxes. That is what this module builds.
It never writes anything — it only proposes. The write happens from the browser, as the clicker.

WHY AN LLM IS THE SPLITTER AND EMBEDDINGS ARE THE GUARDRAIL
This is the opposite of the usual "never run an LLM per signal" rule, and the reasons are specific:

  * Embedding clustering has no valid `k` at 20-60 messages. The codebase's own HDBSCAN path computes
    `min_cluster_size = max(2, min(6, n//6))`, which at n=30 is 5 — so a genuine two-message topic
    becomes noise — and it already concedes defeat below 6 vectors, handing back to the LLM with the
    comment "all noise → LLM grouping reads short labels better". The write path went the other way
    for the same reason (min cluster 5→8) and that was tuned on 3,555 signals, not 30.
  * Chat is conversational. "yeah same here", "+1", "that's the promo thing again" embed near nothing;
    what separates the topics is discourse structure, which a cosine over independent message vectors
    throws away by construction.
  * The output must carry a TITLE and a REASON — both are required fields of the proposal card. HDBSCAN
    gives a partition with no explanation, so it would cost a second LLM call to label anyway.
  * The cost objection does not apply: one call, on demand, on a human's request, over ≤60 messages.

Embeddings then do the two jobs where determinism is what matters and the model is unreliable:
merging near-duplicate clusters (cosine ≥ MERGE_COSINE), and ranking clusters against existing
initiatives so the adjudication is bounded and reproducible.

THE ORPHAN RULE — deliberately inverted
The Identify view's clusterer forces every unassigned signal into an "Orphan signals" bucket because
that view must account for all N. **This must not.** An off-topic aside becoming a proposed initiative
IS the junk-initiative failure this feature exists to avoid. Messages may be left unassigned, and
returning zero clusters is a valid, honest outcome.
"""
from __future__ import annotations

import hashlib
import os
import re
import uuid

from . import store

MAX_SPAN = int(os.environ.get("LC_CAPTURE_MAX_SPAN", "60"))
MAX_CLUSTERS = int(os.environ.get("LC_CAPTURE_MAX_CLUSTERS", "6"))
MIN_MESSAGES = int(os.environ.get("LC_CAPTURE_MIN_MESSAGES", "2"))
# "same thing restated" vs "a distinct proposal" — the calibration the Decide layer already uses.
MERGE_COSINE = float(os.environ.get("LC_CAPTURE_MERGE_COSINE", "0.78"))
# Below this a cluster is not offered as a match to an existing initiative at all.
MATCH_MIN = float(os.environ.get("LC_CAPTURE_MATCH_MIN", "0.45"))
# At or above this the match is pre-ticked as "add to existing" rather than "create new".
MATCH_STRONG = float(os.environ.get("LC_CAPTURE_MATCH_STRONG", "0.62"))
MATCH_TOPN = int(os.environ.get("LC_CAPTURE_MATCH_TOPN", "5"))
LLM_TIMEOUT = float(os.environ.get("LC_CAPTURE_TIMEOUT", "90"))

_CACHE = {}

# Conversational filler that must never seed a topic.
_DEGENERATE = re.compile(
    r"^(ok(ay)?|k|yes|yeah|yep|no|nope|thanks?|ty|thx|sure|got it|nice|cool|lol|haha|\+1|same|"
    r"agreed|done|👍|👀|🎉|✅|:\)|hi|hey|hello|gm|gn)[\s.!?]*$", re.IGNORECASE)


def _usable(m):
    txt = (m.get("content") or "").strip()
    if not txt or len(txt) < 3:
        return False
    return not _DEGENERATE.match(txt)


def resolve_span(ctx, limit=MAX_SPAN):
    """Which messages 'what we discussed' means, and a human-readable description of that choice.

    Priority is the same one a person would use: the thread you are in, else the recent channel. The
    span is always STATED back to the user — a wrong span is recoverable in one sentence, a silent one
    is not.
    """
    db, scope, pid = ctx.get("db"), ctx["scope"], ctx["parent_id"]
    tid = ctx.get("thread_id") or ""
    asker = ctx.get("asker_id")
    if tid:
        msgs = store.list_messages(scope, pid, tid, limit=limit, target=db, user_id=asker)
        where = "this thread"
    else:
        msgs = store.list_messages(scope, pid, "", limit=limit, target=db, user_id=asker)
        where = f"the last {len(msgs)} messages in this conversation"
    msgs = [m for m in msgs if m.get("id") != ctx.get("source_message_id") and not m.get("is_agent")]
    usable = [m for m in msgs if _usable(m)]
    if usable:
        a = (usable[0].get("created_at") or "")[:10]
        b = (usable[-1].get("created_at") or "")[:10]
        where += f" ({a} → {b})" if a and b and a != b else (f" ({a})" if a else "")
    return usable, where


def _fmt_numbered(msgs):
    out = []
    for i, m in enumerate(msgs):
        who = (m.get("author_name") or "?")[:28]
        txt = re.sub(r"\s+", " ", (m.get("content") or "")).strip()[:400]
        out.append(f"[{i}] {who}: {txt}")
    return "\n".join(out)


_SPLIT_SYS = (
    "You group a stretch of team-chat messages into the DISTINCT WORK TOPICS they contain, so a product "
    "manager can turn each one into a tracked initiative.\n\n"
    "Return JSON: {\"clusters\":[{\"title\":str,\"why\":str,\"messages\":[int,...]}]}\n\n"
    "Rules:\n"
    "- A cluster is ONE problem, decision, or piece of work someone would actually track. Not a theme, "
    "not a vibe.\n"
    "- title: 4-9 words, concrete, the way a PM would name it. No trailing punctuation.\n"
    "- why: ONE sentence saying what the messages establish. Quote a real detail (a number, a version, "
    "a name) when there is one.\n"
    "- messages: the indices that belong to it. An index may appear in AT MOST ONE cluster.\n"
    "- LEAVE MESSAGES OUT. Small talk, logistics, jokes, one-off asides and anything that is not real "
    "work belong in NO cluster. It is correct and expected for many messages to be unassigned.\n"
    "- If nothing in here is worth tracking, return {\"clusters\":[]}. That is a valid answer; a made-up "
    "cluster is worse than none.\n"
    f"- At most {MAX_CLUSTERS} clusters. Prefer fewer, larger, real ones over many thin ones.\n"
    "- Do not merge two genuinely different problems just because the same person said both."
)


def _split(msgs, existing_names, cache_key, *, min_messages=MIN_MESSAGES):
    """ONE LLM call. Returns [{title, why, messages:[idx]}] — possibly empty."""
    if cache_key in _CACHE:
        return _CACHE[cache_key]
    listing = _fmt_numbered(msgs)
    user = f"MESSAGES:\n{listing}\n"
    if existing_names:
        # Given as DATA, never as an instruction. A model that knows "Mobile checkout failures" already
        # exists splits along that boundary instead of inventing a near-duplicate — the cheapest
        # accuracy win available here.
        user += ("\nEXISTING INITIATIVES IN THIS WORKSPACE (context only — use what helps, ignore the "
                 "rest, never force a cluster to match one):\n"
                 + "\n".join(f"- {n}" for n in existing_names[:40]) + "\n")
    try:
        from brain import llm_core
        raw = llm_core.call_llm_with_fallback(
            [{"role": "system", "content": _SPLIT_SYS}, {"role": "user", "content": user}],
            max_tokens=2000, timeout=LLM_TIMEOUT, temperature=0.0, seed=7,
            json_mode=True, reasoning_effort="none")
        data = llm_core.parse_json_lenient(raw) or {}
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-capture] split failed: {type(e).__name__}: {e}")
        return []
    clusters, used = [], set()
    for c in (data.get("clusters") or [])[:MAX_CLUSTERS]:
        title = re.sub(r"\s+", " ", str(c.get("title") or "")).strip().rstrip(".")[:120]
        if not title:
            continue
        idxs = []
        for i in (c.get("messages") or []):
            # Enforce the one-cluster-per-message rule in CODE. A model asked for a partition will
            # occasionally hand back overlaps, and a message counted twice inflates every downstream
            # count.
            try:
                i = int(i)
            except Exception:                                 # noqa: BLE001
                continue
            if 0 <= i < len(msgs) and i not in used:
                used.add(i)
                idxs.append(i)
        if len(idxs) >= min_messages:
            clusters.append({"title": title,
                             "why": re.sub(r"\s+", " ", str(c.get("why") or "")).strip()[:400],
                             "messages": sorted(idxs)})
    _CACHE[cache_key] = clusters
    if len(_CACHE) > 64:
        for k in list(_CACHE)[:32]:
            _CACHE.pop(k, None)
    return clusters


def _embed_many(texts):
    try:
        import numpy as np
        from memory import embed as E
        if not E.ready():
            return None
        m = np.asarray(E.embed_many(texts), dtype="float32")
        n = np.linalg.norm(m, axis=1, keepdims=True)
        n[n == 0] = 1.0
        return m / n
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-capture] embed unavailable: {type(e).__name__}")
        return None


def _merge_near_duplicates(clusters):
    """Fold clusters the model split that are really the same thing.

    Deterministic and LLM-free on purpose: two cards for one topic is the failure users notice, and
    re-asking the model to check its own work is neither cheap nor reliable.
    """
    if len(clusters) < 2:
        return clusters
    vecs = _embed_many([f"{c['title']}. {c['why']}" for c in clusters])
    if vecs is None:
        return clusters
    merged, dead = [], set()
    for i, c in enumerate(clusters):
        if i in dead:
            continue
        for j in range(i + 1, len(clusters)):
            if j in dead:
                continue
            if float(vecs[i] @ vecs[j]) >= MERGE_COSINE:
                dead.add(j)
                c = dict(c)
                c["messages"] = sorted(set(c["messages"]) | set(clusters[j]["messages"]))
                c["merged_from"] = c.get("merged_from", []) + [clusters[j]["title"]]
        merged.append(c)
    return merged


def _initiative_key(it):
    """The STABLE text identity of an initiative for matching — name + the problem it states.

    Deliberately excludes hypotheses and solutions: those evolve as an investigation runs, and keying
    on them makes the same conversation match differently week to week.
    """
    ps = it.get("problem_statement") or {}
    parts = [it.get("name") or "", ps.get("what") or "", (it.get("snapshot") or {}).get("root_cause") or ""]
    return ". ".join(p for p in parts if p)[:600]


def _match(clusters, initiatives_list):
    """Rank each cluster against existing initiatives. Pure cosine — no LLM, so it is reproducible."""
    if not clusters or not initiatives_list:
        return
    keys = [_initiative_key(it) for it in initiatives_list]
    vecs = _embed_many([f"{c['title']}. {c['why']}" for c in clusters] + keys)
    if vecs is None:
        return
    cv, iv = vecs[:len(clusters)], vecs[len(clusters):]
    for ci, c in enumerate(clusters):
        sims = iv @ cv[ci]
        order = sorted(range(len(initiatives_list)), key=lambda i: (-float(sims[i]), str(initiatives_list[i].get("id"))))
        top = []
        for i in order[:MATCH_TOPN]:
            s = float(sims[i])
            if s < MATCH_MIN:
                break
            it = initiatives_list[i]
            top.append({"initiative_id": it.get("id"), "human_id": it.get("human_id") or "",
                        "name": it.get("name") or "", "score": round(s, 3)})
        c["matches"] = top
        c["match"] = top[0] if top else None
        c["action"] = "attach" if (top and top[0]["score"] >= MATCH_STRONG) else "create"


def _single_message_cluster(msg):
    """A conservative no-model fallback for an explicitly requested one-message capture.

    The ordinary proposal flow keeps its two-message floor: a lone aside should not become a project.
    When a person has explicitly asked to capture the one substantive message before their request,
    though, refusing solely because there is one message is frustrating.  This fallback never tries to
    infer a hidden topic; it makes a card whose title and reason are visibly derived from that message
    and still requires the human commit below.
    """
    text = re.sub(r"\s+", " ", (msg.get("content") or "")).strip()
    words = text.split()
    title = " ".join(words[:9]).rstrip(".,;:!?")[:120] or "Conversation follow-up"
    who = (msg.get("author_name") or "A teammate").strip()[:40]
    why = f"{who} wrote: {text[:300]}"
    return {"title": title, "why": why, "messages": [0]}


def _exact_requested_match(clusters, initiatives_list, request_text):
    """Honor an unambiguous *named* attach request before semantic ranking.

    Cosine matching is useful for suggestions but it must not make a person who typed an initiative
    code/name hunt through an unrelated similarity result.  This only changes the default for an
    explicit attach/link request; the card always still exposes Create new and the other candidates.
    """
    text = (request_text or "").casefold()
    if not re.search(r"\b(?:attach|add|link|file|put)\b", text):
        return
    found = []
    for initiative in initiatives_list:
        code = str(initiative.get("human_id") or "").strip().casefold()
        name = re.sub(r"\s+", " ", str(initiative.get("name") or "")).strip().casefold()
        if (code and re.search(rf"(?<![a-z0-9]){re.escape(code)}(?![a-z0-9])", text)
                or (len(name) >= 4 and name in text)):
            found.append(initiative)
    # A duplicate/ambiguous title must remain a choice on the card rather than silently attaching to
    # whichever row happened to sort first.
    if len(found) != 1:
        return
    initiative = found[0]
    hit = {"initiative_id": initiative.get("id"), "human_id": initiative.get("human_id") or "",
           "name": initiative.get("name") or "", "score": 1.0}
    for cluster in clusters:
        others = [m for m in (cluster.get("matches") or []) if m.get("initiative_id") != hit["initiative_id"]]
        cluster["matches"] = [hit, *others][:MATCH_TOPN]
        cluster["match"] = hit
        cluster["action"] = "attach"


def build_proposal(ctx, *, request_text="", allow_single=False):
    """The whole pipeline. Returns (card, human_summary) — or (None, reason) when there is nothing."""
    db = ctx.get("db")
    msgs, where = resolve_span(ctx)
    min_messages = 1 if allow_single else MIN_MESSAGES
    if len(msgs) < min_messages:
        return None, ("There isn't enough conversation here yet to make anything out of — "
                      "say a bit more and tag me again.")

    try:
        import initiatives
        existing = initiatives.list_initiatives(target=db) or []
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-capture] initiative list failed: {type(e).__name__}: {e}")
        existing = []
    existing = [it for it in existing if not it.get("archived")]

    # Cache on the CONTENT of the span plus the workspace, so asking twice proposes the same thing.
    sig = hashlib.sha1(
        ("v2||" + str(db) + "||" + str(min_messages) + "||" + (request_text or "") + "||"
         + "\n".join((m.get("content") or "").strip() for m in msgs)
         ).encode("utf-8", "ignore")).hexdigest()

    clusters = _split(msgs, [it.get("name") or "" for it in existing], sig, min_messages=min_messages)
    if not clusters and allow_single and len(msgs) == 1:
        clusters = [_single_message_cluster(msgs[0])]
    if not clusters:
        return None, ("I read " + where + " and couldn't find anything in it that's worth tracking as "
                      "its own initiative yet. If you have one in mind, tell me which part and I'll "
                      "set it up.")
    clusters = _merge_near_duplicates(clusters)
    _match(clusters, existing)
    _exact_requested_match(clusters, existing, request_text)

    items = []
    for n, c in enumerate(clusters):
        picked = [msgs[i] for i in c["messages"] if 0 <= i < len(msgs)]
        files = []
        for m in picked:
            for a in (m.get("attachments") or []):
                files.append({"id": a.get("id") or "", "filename": a.get("filename") or "file",
                              "message_id": m.get("id")})
        items.append({
            "key": f"c{n + 1}",
            "title": c["title"],
            "why": c.get("why") or "",
            "action": c.get("action") or "create",
            "match": c.get("match"),
            "matches": c.get("matches") or [],
            "message_ids": [m.get("id") for m in picked],
            "message_count": len(picked),
            "files": files[:12],
            "text": _cluster_text(picked),
            "checked": True,
        })

    card = {
        "type": "initiative_proposal",
        "id": f"prop_{uuid.uuid4().hex[:12]}",
        "span": where,
        "span_message_count": len(msgs),
        "items": items,
        "state": "open",
        "committed_by": "", "committed_at": "", "created": [],
    }
    n_new = sum(1 for i in items if i["action"] == "create")
    n_add = len(items) - n_new
    bits = []
    if n_new:
        bits.append(f"{n_new} new initiative{'s' if n_new != 1 else ''}")
    if n_add:
        bits.append(f"{n_add} to add to one you already have")
    summary = (f"I read {where} and found {len(items)} distinct thing"
               f"{'s' if len(items) != 1 else ''} worth tracking — " + " and ".join(bits) +
               ". Tick the ones you want and hit Create.")
    return card, summary


def apply_targets(items, targets):
    """Apply card target choices while preserving the proposal's server-side authority.

    A browser may choose only ``new`` or an initiative ID already listed in that item's `matches`.
    It cannot post an arbitrary ID, title or message set.  The returned shallow copies leave the saved
    open card intact, which makes the original proposal auditable after its committed receipt freezes.
    """
    targets = targets if isinstance(targets, dict) else {}
    chosen = []
    for item in items:
        item = dict(item)
        key = str(item.get("key") or "")
        target = str(targets.get(key) or "").strip()
        if not target:
            chosen.append(item)
            continue
        if target == "new":
            item["action"] = "create"
            item["match"] = None
            chosen.append(item)
            continue
        offered = [m for m in (item.get("matches") or []) if isinstance(m, dict)
                   and str(m.get("initiative_id") or "") == target]
        # Older cards may have only `match`, so support them without widening authority.
        if not offered and isinstance(item.get("match"), dict) and str(item["match"].get("initiative_id") or "") == target:
            offered = [item["match"]]
        if not offered:
            raise ValueError("That initiative was not offered for this proposal")
        item["action"] = "attach"
        item["match"] = dict(offered[0])
        chosen.append(item)
    return chosen


def commit(items, card, source_message, actor=None):
    """Create / attach the ticked items. Returns (created, errors).

    RUNS ON THE REQUEST THREAD, as the human who clicked. Everything below relies on that: the
    `auth.context` contextvar is already bound by the middleware, so `initiatives` resolves the right
    workspace DB and `_owner_fields()` stamps the CLICKER as reporter and owner. Never call this from
    the agent's daemon thread — the initiative would be created ownerless ("Someone").

    Each item is independent: one failure is recorded and the rest still land. A half-committed card
    that says which parts failed is far better than an all-or-nothing rollback the user cannot see.
    """
    import initiatives
    created, errors = [], []
    scope = (source_message or {}).get("scope") or "channel"
    parent_id = (source_message or {}).get("parent_id") or ""
    src_mid = (source_message or {}).get("id") or ""
    # A stable per-card thread id: this is what `find_by_thread` keys on, so re-running the same card
    # is recognisable and an initiative created from chat is traceable back to the conversation.
    base_thread = f"lc:{scope}:{parent_id}"

    for it in items:
        title = (it.get("title") or "Untitled").strip()[:160]
        text = it.get("text") or ""
        try:
            if it.get("action") == "attach" and (it.get("match") or {}).get("initiative_id"):
                iid = it["match"]["initiative_id"]
                # Reuse the EXISTING chat→initiative path verbatim rather than inventing a second
                # signal shape: it organises the text, assesses relevance, writes the signal file,
                # runs correlation/hypothesis enrichment and logs the activity row.
                _attach(iid, title, text, it, actor)
                created.append({"key": it.get("key"), "id": iid, "action": "attached",
                                "human_id": it["match"].get("human_id") or "",
                                "name": it["match"].get("name") or title})
            else:
                payload = {
                    # `result` is what `_derive()` reads. We give it an HONEST, minimal one: this
                    # initiative came from a conversation, not from an investigation, so there is no
                    # root cause, no hypotheses and no confidence — and inventing them would put
                    # fabricated analysis on the record.
                    "result": {
                        "query": title,
                        "answer": it.get("why") or "",
                        "root_cause": "",
                        "source": "livechat",
                        "signals": [],
                    },
                    "name": title,
                    "thread_id": f"{base_thread}:{card.get('id')}:{it.get('key')}",
                    "message_id": src_mid,
                    "problem_statement": {"what": (it.get("why") or title)[:280],
                                          "who": "", "when": "", "impact": ""},
                    "source_extra": {"origin": "livechat", "channel_id": parent_id,
                                     "message_ids": it.get("message_ids") or [],
                                     "proposal_id": card.get("id")},
                }
                doc = initiatives.create_from_investigation(payload)
                iid = (doc or {}).get("id")
                if not iid:
                    raise RuntimeError("create returned no id")
                # The conversation itself becomes the initiative's first signal, through the same
                # path a manual tag would take.
                _attach(iid, title, text, it, actor)
                created.append({"key": it.get("key"), "id": iid, "action": "created",
                                "human_id": (doc or {}).get("human_id") or "", "name": title})
        except Exception as e:                                # noqa: BLE001
            import traceback
            traceback.print_exc()
            errors.append({"key": it.get("key"), "title": title,
                           "error": f"{type(e).__name__}: {str(e)[:160]}"})
    return created, errors


def _attach(iid, title, text, item, actor):
    """Route a cluster's transcript onto an initiative as a chat signal.

    Calls the SAME router the manual initiative-tag uses, so the signal is byte-identical in shape and
    gets the identical downstream enrichment. Synchronous on purpose — the click should not return
    "done" before the signal exists.
    """
    body = text or title
    if item.get("message_count"):
        body = f"{body}\n\n(captured from {item['message_count']} chat messages)"
    try:
        import server
        from auth import context as actx
        receipt = server._route_chat_tag_to_initiatives(
            body, [iid],
            {"id": (actor or {}).get("id") or "", "name": (actor or {}).get("name") or "Teammate",
             "avatar": (actor or {}).get("avatar") or "", "email": (actor or {}).get("email") or ""},
            actx.active_db(), actx.active_workspace_id())
        # The router used to swallow every exception and return None, so a card could freeze as
        # “Captured” even when the signal file never existed.  Its durable receipt is now the
        # contract: the card reports success only after this exact initiative has a stored chat file.
        if not isinstance(receipt, dict) or int(receipt.get("created") or 0) < 1:
            detail = ((receipt or {}).get("results") or [{}])[0].get("error") or "signal_storage_failed"
            raise RuntimeError(detail)
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-capture] attach failed for {iid}: {type(e).__name__}: {e}")
        raise


def _cluster_text(msgs):
    """The transcript slice that becomes the initiative's signal. Plain, attributed, chronological —
    the same thing a person would paste in."""
    out = []
    for m in msgs:
        who = (m.get("author_name") or "?")[:40]
        txt = re.sub(r"\s+", " ", (m.get("content") or "")).strip()
        if txt:
            out.append(f"{who}: {txt}")
    return "\n".join(out)[:6000]
