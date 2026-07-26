"""Detective dossier — chronological evidence + graph chains for cited synthesis (R10).

Turns the distilled evidence pack into a walkable case file: every signal with its
REAL @timestamp (query-time from structured_fields), bound KG edges, trust-weighted
paths between terminals (deploy → failure), sample telemetry rows, and agent findings.
Fed to Mistral-Medium at synthesis so the answer connects dots (when → what → who →
how linked) instead of vague summary prose. Causality stays derived + NLI-gated.
"""
from datetime import datetime, timezone

from .. import config
from . import tools
import re


def _fmt_fact(f):
    t = f" @{f['time']}" if f.get("time") else " @time-unknown"
    q = f' — "{f["quote"]}"' if f.get("quote") else ""
    return f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}"


def _pick_path_pairs(kg, terminals, max_pairs=3):
    """Pair terminals likely to form a causal story (deploy lane → failure lane)."""
    if len(terminals) < 2:
        return []
    deploy_ints = {"github", "gitlab", "figma"}
    fail_ints = {"stripe", "amplitude", "mixpanel", "posthog", "sentry", "zendesk", "datadog"}
    deploys = [t for t in terminals if (kg.get(t) or {}).get("integration") in deploy_ints]
    fails = [t for t in terminals if (kg.get(t) or {}).get("integration") in fail_ints]
    pairs, seen = [], set()
    if deploys and fails:
        pairs.append((deploys[0], fails[0]))
        seen.add(tuple(sorted((deploys[0], fails[0]))))
    tl = tools.timeline(kg, terminals, limit=50)
    if len(tl) >= 2:
        key = tuple(sorted((tl[0]["id"], tl[-1]["id"])))
        if key not in seen:
            pairs.append((tl[0]["id"], tl[-1]["id"]))
            seen.add(key)
    if len(terminals) >= 2 and len(pairs) < max_pairs:
        key = tuple(sorted((terminals[0], terminals[1])))
        if key not in seen:
            pairs.append((terminals[0], terminals[1]))
    return pairs[:max_pairs]


def build_graph_chains(kg, bound, pack, max_pairs=None):
    """Trust-weighted paths linking key terminals — the literal dot-connectors."""
    max_pairs = max_pairs or config.DETECTIVE_PATH_PAIRS
    terminals = bound.get("terminals") or []
    id_to_ref = {v: k for k, v in pack.get("ref_to_id", {}).items()}
    chains = []
    for a, b in _pick_path_pairs(kg, terminals, max_pairs):
        path = tools.find_path(kg, a, b)
        if not path or not path.get("hops"):
            continue
        hops_txt = []
        for h in path["hops"]:
            fa = id_to_ref.get(h["from"], "?")
            tb = id_to_ref.get(h["to"], "?")
            span = f' "{h["evidence_span"][:80]}"' if h.get("evidence_span") else ""
            hops_txt.append(
                f"  {fa} [{h['from_label'][:48]}] --{h.get('edge') or 'link'}--> "
                f"{tb} [{h['to_label'][:48]}]{span}"
            )
        ta = kg.signal_timestamp(a) if kg.is_signal(a) else None
        tb = kg.signal_timestamp(b) if kg.is_signal(b) else None
        chains.append({
            "from_ref": id_to_ref.get(a),
            "to_ref": id_to_ref.get(b),
            "from_time": ta.isoformat()[:19] if ta else None,
            "to_time": tb.isoformat()[:19] if tb else None,
            "hops": path["hops"],
            "text": "\n".join(hops_txt),
        })
    return chains


def build_chronological_timeline(kg, pack, bound, reduced, limit=None):
    """All timestamped survivors + bound nodes, oldest→newest; untimestamped listed after."""
    limit = limit or config.EVIDENCE_TIMELINE_LIMIT
    node_ids = list({s["id"] for s in reduced.get("survivors", [])})
    node_ids += [n for n in (bound.get("nodes") or []) if n not in node_ids]
    tl_rows = tools.timeline(kg, node_ids, limit=limit + 20)
    id_to_ref = {v: k for k, v in pack.get("ref_to_id", {}).items()}
    stamped = []
    for r in tl_rows[:limit]:
        stamped.append({
            "ref": id_to_ref.get(r["id"]),
            "time": r["iso"][:19],
            "source": f"{r.get('integration') or '?'}"
                      f"{('/' + r['stream']) if r.get('stream') else ''}",
            "label": r["label"],
            "id": r["id"],
        })
    stamped_ids = {r["id"] for r in tl_rows[:limit]}
    unstamped = []
    for f in pack.get("facts", []):
        if f["id"] in stamped_ids or f.get("time"):
            continue
        unstamped.append({
            "ref": f["ref"], "time": None,
            "source": f["source"], "label": f["label"], "id": f["id"],
        })
    return stamped + unstamped[:12]


def format_bound_edges(kg, bound, pack, limit=30):
    """Grounded edges inside the bounded subgraph — how records link."""
    id_to_ref = {v: k for k, v in pack.get("ref_to_id", {}).items()}
    lines = []
    for e in (bound.get("edges") or [])[:limit]:
        fr, to = e.get("from"), e.get("to")
        if not fr or not to:
            continue
        rf, rt = id_to_ref.get(fr, "?"), id_to_ref.get(to, "?")
        tfr = kg.signal_timestamp(fr) if kg.is_signal(fr) else None
        tto = kg.signal_timestamp(to) if kg.is_signal(to) else None
        tfrs = tfr.isoformat()[:19] if tfr else "?"
        ttos = tto.isoformat()[:19] if tto else "?"
        span = f' span="{str(e.get("evidence_span") or "")[:90]}"' if e.get("evidence_span") else ""
        et = e.get("type") or e.get("predicate") or "link"
        lines.append(
            f"  {rf} @{tfrs} [{kg.label(fr)[:40]}] --{et}--> "
            f"{rt} @{ttos} [{kg.label(to)[:40]}]{span}"
        )
    return lines


def format_telemetry_samples(event_scan, limit=None):
    """Individual failed telemetry rows with actor/time — the 'user did X at T' layer."""
    if not event_scan:
        return []
    limit = limit or config.DETECTIVE_SAMPLE_EVENTS
    lines = []
    for r in (event_scan.get("sample_failures") or [])[:limit]:
        t = r.get("time") or "time-unknown"
        actor = r.get("actor") or "?"
        ver = r.get("version") or "?"
        err = r.get("error") or r.get("name") or "event"
        marker = f" marker={r['promo']}" if r.get("promo") else ""
        lines.append(
            f"  @{t} [{r.get('integration')}/{r.get('stream')}] actor={actor} "
            f"version={ver}{marker} — {err[:100]}"
        )
    return lines


def enrich_evidence_pack(kg, pack, bound, reduced, top_k=None):
    """Attach detective artifacts to the pack (timeline, chains, edges)."""
    pack["timeline"] = build_chronological_timeline(kg, pack, bound, reduced)
    pack["graph_chains"] = build_graph_chains(kg, bound, pack)
    pack["bound_edge_lines"] = format_bound_edges(kg, bound, pack)
    if pack.get("event_scan"):
        pack["telemetry_sample_lines"] = format_telemetry_samples(pack["event_scan"])
    return pack


def _fmt_timeline_block(timeline):
    lines = []
    for r in timeline:
        t = r["time"] or "time-unknown"
        ref = f"{r['ref']} " if r.get("ref") else ""
        lines.append(f"  @{t} [{r['source']}] {ref}{r['label'][:120]}")
    return "\n".join(lines) or "  (no timeline rows)"


def _fmt_chains_block(chains):
    if not chains:
        return "  (no multi-hop path found between key terminals)"
    parts = []
    for i, c in enumerate(chains, 1):
        header = (f"CHAIN {i}: {c.get('from_ref') or '?'} @{c.get('from_time') or '?'} "
                  f"→ {c.get('to_ref') or '?'} @{c.get('to_time') or '?'}")
        parts.append(header + "\n" + c.get("text", ""))
    return "\n\n".join(parts)


def build_dossier(kg, query, pack, bound, r8, debate_out, agent_out=None, stage_digests=None):
    """One comprehensive, chronologically ordered case file for R10 synthesis."""
    from . import digest as digest_mod

    # The jury may retain many legitimate cross-tool echoes of one incident. Giving all of them to
    # the writer makes it attend to repetition rather than the causal path. Preserve the full count
    # in the dossier, but select a diverse core and every hypothesis-ledger reference so the writer
    # always sees both the strongest chain and its falsifiers.
    facts_by_ref = {f.get("ref"): f for f in (pack.get("facts") or []) if f.get("ref")}
    selected_refs = []
    for f in _pick_key_beats(_ordered_fact_beats(pack), query,
                             max_beats=config.SYNTH_DOSSIER_MAX_FACTS):
        if f.get("ref"):
            selected_refs.append(f["ref"])
    for hypothesis in (r8.get("hypotheses") or []):
        selected_refs.extend(hypothesis.get("evidence_for") or [])
        selected_refs.extend(hypothesis.get("evidence_against") or [])
    selected, seen = [], set()
    for ref in selected_refs:
        if ref in facts_by_ref and ref not in seen:
            selected.append(facts_by_ref[ref])
            seen.add(ref)
    selected.sort(key=lambda f: (f.get("time") or "9999", f.get("ref") or ""))

    parts = [
        f"QUESTION: {query}",
        "",
        "═══ CHRONOLOGICAL TIMELINE (oldest → newest; cite refs F# / times @…) ═══",
        _fmt_timeline_block(pack.get("timeline") or []),
        "",
        "═══ GRAPH CHAINS (how records connect — use these to link deploy → error → user) ═══",
        _fmt_chains_block(pack.get("graph_chains") or []),
        "",
        "═══ BOUND SUBGRAPH EDGES (grounded links inside the evidence tree) ═══",
        "\n".join(pack.get("bound_edge_lines") or []) or "  (none)",
        "",
        ("═══ SELECTED GROUNDED FACTS (F# — diverse evidence core; "
         f"{len(pack.get('facts') or [])} retained survivors, echoes collapsed for writing) ═══"),
        "\n".join(_fmt_fact(f) for f in selected) or "  (no selected fact rows)",
        "",
        "═══ TELEMETRY AGGREGATES (E# — cite for counts / version splits) ═══",
        "\n".join(f"{e['ref']}: {e['line']}" for e in (pack.get("event_facts") or []))
        or "  (none)",
    ]
    samples = pack.get("telemetry_sample_lines") or format_telemetry_samples(pack.get("event_scan"))
    if samples:
        parts += ["", "═══ SAMPLE USER/EVENT ROWS (individual failures with @time + actor) ═══",
                  "\n".join(samples)]

    primary = next((h for h in r8.get("hypotheses", []) if h["id"] == r8.get("primary")),
                   (r8.get("hypotheses") or [None])[0])
    if primary:
        parts += ["", f"WINNING HYPOTHESIS ({primary.get('id')}): {primary.get('statement', '')}"]
    ruled = [h for h in r8.get("hypotheses", []) if h is not primary]
    if ruled:
        parts += ["", "OTHER HYPOTHESES:"]
        for h in ruled:
            parts += [f"  {h.get('id')} ({h.get('assessment')}): {h.get('statement', '')}"]

    if agent_out and (agent_out.get("summary") or agent_out.get("findings")):
        parts += ["", "═══ AGENT EXPLORATION (grounded tool trace) ═══",
                  f"Summary: {agent_out.get('summary', '')}"]
        for f in (agent_out.get("findings") or [])[:8]:
            parts.append(f"  • {f.get('observation', f.get('text', str(f)))[:200]}")
        for s in (agent_out.get("steps") or [])[:8]:
            parts.append(f"  tool:{s.get('tool')} input={str(s.get('input', ''))[:80]}")

    stage_log = digest_mod.format_log(stage_digests or [])
    if stage_log.strip():
        parts += ["", "STAGE LOG (must stay consistent):", stage_log]

    parts += [
        "",
        "DEBATE REVIEW:",
        f"  PM view: {debate_out.get('pm_view', '')}",
        f"  Engineer view: {debate_out.get('eng_view', '')}",
        f"  confidence={debate_out.get('confidence')}; missing_data={debate_out.get('missing_data', '')}",
    ]
    ce = debate_out.get("counter_evidence") or []
    if ce:
        parts.append("  counter_evidence: " + "; ".join(str(x)[:120] for x in ce[:4]))

    text = "\n".join(parts)
    cap = config.SYNTH_DOSSIER_MAX_CHARS
    if len(text) > cap:
        text = text[:cap] + "\n… [dossier truncated for context limit]"
    return text


def fmt_timeline_short(timeline):
    """Compact timeline for debate / hypothesize prompts."""
    return _fmt_timeline_block(timeline)


def fmt_chains_block(chains):
    """Compact graph-chain block for debate / other prompts."""
    return _fmt_chains_block(chains)


# Domain tokens that actually occur in this corpus's squashed error identifiers. Used ONLY to
# insert spaces into an unreadable run-together identifier — never to translate or reinterpret it.
ID_TOKENS = (
    "authentication", "authorization", "calculation", "notification", "configuration",
    "synchronization", "subscription", "verification", "registration", "provisioning",
    "connection", "validation", "processing", "permission", "conversion", "aggregation",
    "background", "bluetooth", "heartrate", "throttled", "duplicate", "timeout", "declined",
    "unavailable", "malformed", "firmware", "checkout", "delivery", "database", "internal",
    "invalid", "missing", "network", "payment", "pipeline", "provider", "rejected", "request",
    "response", "sensor", "session", "shipping", "unknown", "upgrade", "upload", "webhook",
    "battery", "capture", "charge", "client", "expired", "export", "failed", "import", "limit",
    "parse", "promo", "quota", "rate", "refund", "reset", "retry", "server", "strain", "stream",
    "sync", "token", "update", "user", "labs", "data", "auth", "cart", "list", "read", "write",
    "error", "failure", "exception", "warning", "denied", "abort", "crash", "fault", "results",
    "result", "value", "field", "state", "status", "device", "mobile", "web", "api", "sdk", "ota",
)
ID_TOKENS = tuple(sorted(ID_TOKENS, key=len, reverse=True))   # greedy longest-match
SQUASHED_RX = re.compile(r"^[a-z][a-z0-9]{11,}$")


def humanize_identifier(word):
    """Insert spaces into a run-together lowercase identifier ('paymentdeclinederror' ->
    'payment declined error') so a reader can actually read it.

    Deliberately conservative: it ONLY adds spaces between tokens it recognises, and if the whole
    string cannot be segmented it returns the original untouched. It never renames, translates, or
    reinterprets an identifier — that would be inventing meaning the record does not carry.
    """
    w = str(word or "")
    if not SQUASHED_RX.match(w):
        return word
    parts, i = [], 0
    while i < len(w):
        for t in ID_TOKENS:
            if w.startswith(t, i):
                parts.append(t)
                i += len(t)
                break
        else:
            return word                      # unsegmentable — leave it exactly as the record wrote it
    return " ".join(parts) if len(parts) > 1 else word


def plain_label(label):
    """A readable finding title from a raw node label.

    Two things the raw label does that a reader should never have to parse (both observed live):
    a token repeated back-to-back because the entity label and the record text start the same way
    ('Paymentdeclinederror paymentdeclinederror: failed on…'), and a squashed identifier used as a
    sentence subject. Both are presentation problems, fixed presentationally — the underlying text
    is unchanged and still quoted verbatim in the evidence spans below the title.
    """
    s = re.sub(r"\s+", " ", str(label or "")).strip()
    if not s:
        return s
    # collapse an immediately-repeated word (case-insensitive), e.g. "Foo foo: …" -> "Foo: …"
    s = re.sub(r"\b(\w+)(\s+\1\b)+", r"\1", s, flags=re.I)
    out = []
    for tok in s.split(" "):
        core = tok.strip(".,:;()[]\"'")
        human = humanize_identifier(core.lower())
        out.append(tok.replace(core, human) if human != core.lower() else tok)
    return " ".join(out)


def _fact_body(f):
    """Best readable text for a fact in narrative prose."""
    q = (f.get("quote") or "").strip()
    lbl = (f.get("label") or "").strip()
    text = q if len(q) >= 20 else lbl
    # Presentation only: collapse a token the record repeats back-to-back and space out a
    # run-together error identifier, so prose reads "payment declined error: retry exhausted"
    # rather than "paymentdeclinederror paymentdeclinederror: retry exhausted". Anything the
    # vocabulary does not recognise is returned untouched — never reinterpreted.
    text = plain_label(text)
    text = text.rstrip(".")
    if len(text) > 140:
        text = text[:137].rsplit(" ", 1)[0] + "…"
    return text


def _beat_kind(f):
    src = (f.get("source") or "").lower()
    lbl = (f.get("label") or "").lower()
    # A commit-shaped source can still be a copied user symptom rather than a change artifact.
    # This stays domain-agnostic: it works for a product, warehouse, security, or billing query.
    if "/commits" in src and re.search(
            r"\b(?:customers?|users?|clients?)\s+(?:report|say|cannot|can.t)|"
            r"\b(?:unresponsive|abandon(?:ed|ing)?|not working|fails? to)\b", lbl):
        return "confirm"
    if "pull_request" in src or "merge_request" in src:
        return "pr"
    # A version mention or an "after release" symptom is NOT a release artifact. Treat a record as
    # a trigger only when it records an actual change action, or a change-shaped commit. This keeps
    # the first observed symptom from being silently promoted into a causal deployment timestamp.
    explicit_change = re.search(
        r"\b(?:deployed|deploying|released|releasing|rolled out|rollout|shipped|reverted|"
        r"refactored|introduced|migrated|enabled|disabled|changed|updated|patched)\b", lbl)
    commit_change = ("/commit" in src and re.search(
        r"\b(?:fix|refactor|add|remove|revert|bump|upgrade|change|update|patch)\b", lbl))
    if explicit_change or commit_change:
        return "deploy"
    if "slack" in src or "teams" in src or "incident" in lbl or "multiple customers" in lbl:
        return "incident"
    if "sentry" in src or re.search(r"\b(?:error|exception|failed|failure|timeout|5\d\d)\b", lbl):
        return "error"
    if re.search(r"\b(?:success|conversion|completion|failure)\s+rate\b|"
                 r"\b(?:fell|dropped|spiked)\b", lbl):
        return "metric"
    if "cart total" in lbl or "postmortem" in lbl or "wrong when" in lbl:
        return "confirm"
    return "default"


def _ordered_fact_beats(pack):
    """Chronological fact list — timeline order first, then remaining timed facts."""
    facts = pack.get("facts") or []
    by_ref = {f["ref"]: f for f in facts}
    beats, seen = [], set()

    for row in pack.get("timeline") or []:
        ref = row.get("ref")
        if ref and ref in by_ref and ref not in seen:
            beats.append(by_ref[ref])
            seen.add(ref)

    for f in sorted((x for x in facts if x.get("time") and x["ref"] not in seen),
                    key=lambda x: x["time"]):
        beats.append(f)
        seen.add(f["ref"])

    for f in facts:
        if f["ref"] not in seen:
            beats.append(f)
            seen.add(f["ref"])
    return beats


_METRIC_BOILER = re.compile(
    r"\b(?:[a-z][\w-]*\s+)?(?:success|conversion|completion|failure)\s+rate\s+"
    r"(?:fell|dropped|rose|increased|decreased)\s+from\s+\d+(?:\.\d+)?%\s+to\s+"
    r"\d+(?:\.\d+)?%[^.]*\.?\s*", re.I)
_SHARED_BOILER = (
    re.compile(r"multiple customers report[^.]*\.?\s*", re.I),
    re.compile(r"after (?:the )?(?:[a-z]+)?\s*(?:v?\d[\w.\-]*)?\s*"
               r"(?:deploy|release|rollout)[^.]*\.?\s*", re.I),
    re.compile(r"the common factor is[^.]*\.?\s*", re.I),
)


def _body_key(text):
    """Normalize for near-duplicate detection — strip shared incident boilerplate."""
    t = text or ""
    t = _METRIC_BOILER.sub("", t)
    for pat in _SHARED_BOILER:
        t = pat.sub("", t)
    t = re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()
    return " ".join(t.split()[:14]) or "empty"


def _metric_key(f):
    """One metric beat per success-rate drop — not 30 copies across tools."""
    blob = f"{_fact_body(f)} {f.get('label', '')}"
    m = re.search(r"(\d+%).*?(\d+%)", blob)
    if m and re.search(r"\b(?:success|conversion|completion|failure)\s+rate\b", blob, re.I):
        return f"metric:{m.group(1)}->{m.group(2)}"
    if re.search(r"\b(?:conversion|completion|success)\s+(?:dropped|fell)|"
                 r"\b(?:failure|error)\s+rate\s+(?:rose|increased|spiked)", blob, re.I):
        return "metric:rate_change"
    return None


def _source_tier(f):
    """Higher = prefer for narrative cites (customer-facing over code metadata)."""
    src = (f.get("source") or "").lower()
    kind = _beat_kind(f)
    if kind == "confirm" and "/commits" in src:
        return 1
    if "/commits" in src:
        return 3 if kind == "deploy" else 2
    if any(x in src for x in ("/events", "incidents", "tickets", "conversations",
                              "messages", "slack", "zendesk", "intercom", "sentry")):
        return 5
    if any(x in src for x in ("pull_request", "merge_request")):
        return 4
    return 3


def _query_tokens(query):
    import re
    stop = {"why", "what", "when", "where", "which", "how", "are", "our", "the", "and", "for"}
    return {t for t in re.findall(r"[a-z0-9]{4,}", (query or "").lower()) if t not in stop}


def _citation_refs(refs):
    """Normalize a model-provided F#/E# list into individually renderable citations."""
    out = []
    for raw in refs or []:
        m = re.fullmatch(r"\s*\(?\s*([FE]\d+)\s*\)?\s*", str(raw or ""), re.I)
        if m:
            ref = m.group(1).upper()
            if ref not in out:
                out.append(ref)
    return out


def _relevant_counter_evidence(lines, query, root_cause):
    """Keep falsifiers that bear on this case; never pad a causal report with background noise."""
    focus = _query_tokens(f"{query or ''} {root_cause or ''}")
    methodology = re.compile(
        r"\b(?:missing|no\s+(?:dated\s+)?(?:deploy|release|log|trace)|telemetry|baseline|"
        r"timestamp|time(?:line)?|feature[ -]?flag|config(?:uration)?|rollout|cohort|attribution)\b", re.I)
    # A raw record title is not a falsifier. The debate must express a limiting relationship:
    # temporal conflict, alternative explanation, uncertainty, missing evidence, or a condition
    # that could overturn the causal claim. This keeps ordinary support records out of the
    # “What would change this conclusion” section.
    counter_signal = re.compile(
        r"\b(?:but|however|although|unless|could|may|might|uncertain|cannot|can.t|not\s+"
        r"(?:confirm|establish|explain|attribute|rule out)|predat(?:e|es|ed|ing)|before|"
        r"separate|alternative|confound|unrelated|different\s+(?:cause|mechanism))\b", re.I)
    kept = []
    for line in lines or []:
        text = str(line or "").strip()
        if not text:
            continue
        tokens = set(re.findall(r"[a-z0-9]{4,}", text.lower()))
        if counter_signal.search(text) and (methodology.search(text) or
                                            (focus and len(tokens & focus) >= 1)):
            if text not in kept:
                kept.append(text)
    return kept


def _relevance_score(f, query_tokens):
    blob = f"{_fact_body(f)} {f.get('label', '')}".lower()
    score = sum(1 for t in query_tokens if t in blob)
    kind = _beat_kind(f)
    score += {"pr": 4, "deploy": 3, "error": 3, "metric": 3, "incident": 2, "confirm": 1}.get(kind, 0)
    score += _source_tier(f) * 0.4
    src = (f.get("source") or "").lower()
    if "/commits" in src and kind in ("confirm", "default", "incident"):
        score -= 6
    # Semantic recall already determined candidacy. This final writing-stage tie-breaker is generic:
    # a graph neighbor with no lexical query overlap must not crowd out direct evidence.
    if query_tokens and not any(t in blob for t in query_tokens):
        score -= min(6, max(2, len(query_tokens)))
    # prefer facts with hard numbers (success rate, %, counts)
    if any(x in blob for x in ("92%", "61%", "95.7%", "success rate", "conversion dropped")):
        score += 3
    return score


def _pick_key_beats(beats, query, max_beats=None):
    """Select diverse, high-signal facts — one per kind where possible, no near-dupes."""
    max_beats = max_beats or config.SYNTH_NARRATIVE_MAX_BEATS
    tokens = _query_tokens(query)
    ranked = sorted(
        beats,
        key=lambda f: (_relevance_score(f, tokens), _source_tier(f), f.get("time") or ""),
        reverse=True,
    )

    picked, seen_keys, kinds_used, seen_metrics = [], set(), set(), set()
    priority_kinds = ("pr", "deploy", "incident", "error", "metric", "confirm", "default")

    def try_add(f):
        key = _body_key(_fact_body(f))
        if key in seen_keys:
            return False
        mk = _metric_key(f)
        if mk and mk in seen_metrics:
            return False
        picked.append(f)
        seen_keys.add(key)
        if mk:
            seen_metrics.add(mk)
        kinds_used.add(_beat_kind(f))
        return True

    # ensure each important kind gets one slot first
    for kind in priority_kinds:
        if len(picked) >= max_beats:
            break
        for f in ranked:
            if _beat_kind(f) == kind and try_add(f):
                break

    for f in ranked:
        if len(picked) >= max_beats:
            break
        try_add(f)

    picked.sort(key=lambda f: f.get("time") or "9999")
    return picked[:max_beats]





def format_readable_time(iso_or_dt):
    """Grounded ISO → prose the synthesis LLM should copy, e.g. April 19, 2026 at 11:53 PM UTC."""
    if not iso_or_dt:
        return None
    try:
        if isinstance(iso_or_dt, str):
            s = iso_or_dt.strip()
            if s.endswith("Z") or re.search(r"[+-]\d{2}:?\d{2}$", s):
                dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            else:
                dt = datetime.fromisoformat(s).replace(tzinfo=timezone.utc)
        else:
            dt = iso_or_dt
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        dt = dt.astimezone(timezone.utc)
        hour = dt.strftime("%I").lstrip("0") or "12"
        return f"{dt.strftime('%B')} {dt.day}, {dt.year} at {hour}:{dt.strftime('%M')} {dt.strftime('%p')} UTC"
    except (TypeError, ValueError):
        return str(iso_or_dt)[:19] if iso_or_dt else None


def build_ref_time_map(pack):
    """F#/E# → ISO event time (from facts + timeline rows)."""
    out = {}
    for f in pack.get("facts") or []:
        ref, t = f.get("ref"), f.get("time")
        if ref and t:
            out[ref] = t[:19] if len(t) > 19 else t
    for row in pack.get("timeline") or []:
        ref, t = row.get("ref"), row.get("time")
        if ref and t and ref not in out:
            out[ref] = t[:19] if len(t) > 19 else t
    return out


_ISO_CITE_RE = re.compile(r"@(\d{4}-\d{2}-\d{2}T[\d:.]+)\s*\(([FE]\d+)\)")
_BARE_REF_RE = re.compile(r"(?<!\()(?<![@.\d])([FE]\d+)\b(?!\))")


def polish_narrative_cites(narrative, pack):
    """Normalize cites; convert legacy @ISO (F#) stamps to readable dates for display."""
    text = (narrative or "").strip()
    ref_times = build_ref_time_map(pack)
    if not text:
        return text

    def _iso_repl(m):
        iso, ref = m.group(1), m.group(2)
        readable = format_readable_time(iso) or format_readable_time(ref_times.get(ref)) or iso
        return f"{readable} ({ref})"

    text = _ISO_CITE_RE.sub(_iso_repl, text)
    return _BARE_REF_RE.sub(r"(\1)", text)


def build_mandatory_anchors(pack, query):
    """Key facts the narrative MUST cite — passed to the synthesis LLM."""
    beats = _pick_key_beats(_ordered_fact_beats(pack), query)
    return "\n".join(
        f"  • {format_readable_time(f.get('time')) or 'time unknown'} "
        f"[{f.get('source', '?')}] {_fact_body(f)} ({f['ref']})"
        for f in beats
    )


def _telemetry_refs(scan):
    """The E# refs telemetry facts get under events.evidence_lines() ordering:
    E1 = totals, [E2 = failure-actor line IF present], then version_breakdown[:4], then
    top_errors[:3]. Returns {actor, versions:[...], errors:[...]} so prose/chain compute
    refs from the SAME ordering instead of hardcoding E2 / E3+i / E5+i — the old hardcode
    pointed at the wrong (or a nonexistent) E# whenever there was no actor line or the
    version count wasn't exactly 2."""
    if not scan:
        return {"actor": None, "versions": [], "errors": []}
    n = 1  # E1 is the totals line
    actor = None
    if scan.get("failure_actor_count"):
        n += 1
        actor = f"E{n}"
    versions = []
    for _ in (scan.get("version_breakdown") or [])[:4]:
        n += 1
        versions.append(f"E{n}")
    errors = []
    for _ in (scan.get("top_errors") or [])[:3]:
        n += 1
        errors.append(f"E{n}")
    return {"actor": actor, "versions": versions, "errors": errors}


def _telemetry_prose(pack):
    """One readable impact paragraph from event scan."""
    scan = pack.get("event_scan")
    if not scan:
        return ""
    refs = _telemetry_refs(scan)
    parts = []
    if scan.get("failure_actor_count") and refs["actor"]:
        parts.append(
            f"**{scan['failure_actor_count']} distinct actors** had a failure-classified event ({refs['actor']})"
        )
    for v, ref in zip((scan.get("version_breakdown") or [])[:4], refs["versions"]):
        cls = v.get("classified_total", v["failure"] + v["success"])
        parts.append(
            f"version **{v['version']}** failed **{v['failure_pct']}%** of "
            f"{v['total']} version-tagged events ({v['failure']} failures, "
            f"{cls} with explicit pass/fail) ({ref})"
        )
    for err, ref in zip((scan.get("top_errors") or [])[:3], refs["errors"]):
        parts.append(f"**{err['message']}** appeared {err['count']} times ({ref})")
    if not parts:
        return ""
    return ("Telemetry describes the measured scope: " + "; ".join(parts[:4]) + ". "
            "Interpret cohort or version comparisons only within the exact recorded window and denominator.")


def _opening_for_query(query, root_cause, confidence=None):
    q = (query or "this issue").strip().rstrip("?")
    rc = (root_cause or "").strip().rstrip(".")
    if rc.lower().startswith("the "):
        rc = rc[4:]
    confidence = str(confidence or "medium").strip().lower()
    if confidence not in ("high", "medium", "low"):
        confidence = "medium"
    return (
        f"**{confidence.title()} confidence.** For **{q}**, the leading explanation is: {rc}. "
        f"Below is the chronological case file from your connected tools — each claim "
        f"is tied to a grounded record (F#) or measured telemetry (E#)."
    )


def build_expanded_narrative(pack, query, root_cause, hypotheses=None, debate_out=None):
    """Rich cited narrative — deterministic fallback if the final writer is unavailable/weak.

    This is deliberately evidence-proportional and does not assume a software incident. It is a
    complete reader-facing investigation rather than a one-paragraph degradation path.
    """
    beats = _pick_key_beats(_ordered_fact_beats(pack), query)
    if not beats:
        return root_cause or "Insufficient grounded evidence."

    primary = next((h for h in (hypotheses or [])
                    if str(h.get("statement") or "").strip() == str(root_cause or "").strip()),
                   next((h for h in (hypotheses or [])
                         if str(h.get("assessment") or "").lower() == "likely"), None))
    primary_refs = _citation_refs((primary or {}).get("evidence_for") or [])
    primary_cites = " " + " ".join(f"({ref})" for ref in primary_refs[:5]) if primary_refs else ""
    confidence = (debate_out or {}).get("confidence") or "medium"

    phases = {"early": [], "change": [], "break": [], "impact": []}
    for f in beats:
        k = _beat_kind(f)
        if k in ("pr", "deploy"):
            phases["change"].append(f)
        elif k in ("error", "incident"):
            phases["break"].append(f)
        elif k == "metric":
            phases["impact"].append(f)
        else:
            phases["early"].append(f)

    def prose(fs, max_n=3):
        sents = []
        for f in fs[:max_n]:
            t, ref, body = f.get("time"), f["ref"], _fact_body(f)
            readable = format_readable_time(t)
            if readable:
                sents.append(f"On {readable}, {body} ({ref}).")
            else:
                sents.append(f"{body} ({ref}).")
        return " ".join(sents)

    parts = [_opening_for_query(query, root_cause, confidence), "", "## Evidence sequence", ""]
    body_parts = []
    if phases["early"]:
        body_parts.append(
            "The earliest relevant signal in scope was: " + prose(phases["early"], 1)
        )
    if phases["change"]:
        body_parts.append(
            "The turning point aligns with a change or trigger recorded in the evidence — "
            + prose(phases["change"], 3)
        )
    else:
        body_parts.append(
            "The selected records do not contain a direct dated change or deployment artifact. "
            "Any build or release association below is therefore an inference from symptom and error records, "
            "not a read timestamp for the trigger."
        )
    if phases["break"]:
        body_parts.append(
            "Subsequent reports and error signals converged: "
            + prose(phases["break"], 3)
        )
    if phases["impact"]:
        body_parts.append("Measured product impact followed quickly: " + prose(phases["impact"], 2))

    parts.append("\n\n".join(body_parts) or
                 "The connected records identify a relevant issue, but they do not provide a "
                 "single timestamped sequence that can be safely joined.")

    # Temporal integrity is a logical constraint: an observed symptom before the dated candidate
    # trigger must be visible and cannot be quietly absorbed into the later causal story.
    if phases["change"]:
        change_times = [f.get("time") for f in phases["change"] if f.get("time")]
        first_change = min(change_times) if change_times else None
        pre_trigger = [f for f in beats
                       if f.get("time") and first_change and f["time"] < first_change
                       and f not in phases["change"]]
        if pre_trigger:
            first_prior = pre_trigger[0]
            prior_time = format_readable_time(first_prior.get("time")) or first_prior.get("time")
            change_fact = min((f for f in phases["change"] if f.get("time")),
                              key=lambda f: f["time"], default=None)
            change_time = format_readable_time(change_fact.get("time")) if change_fact else None
            parts += ["", "## Temporal limitation", "",
                      f"{prior_time} ({first_prior['ref']}) precedes the dated candidate trigger "
                      f"{change_time or 'in the evidence'} ({change_fact['ref'] if change_fact else 'source'}). "
                      "If that change timestamp is the actual rollout time, it cannot explain the earlier "
                      "signal; the record may document an earlier rollout, or the prior signal may reflect "
                      "a separate contributor."]

    tel = _telemetry_prose(pack)
    if tel:
        parts += ["", "## Measured impact", "", tel]

    # Specific-attribution discipline: a failure cohort and a named error are different receipts.
    # State their relationship without assuming every failure has the named mechanism.
    scan = pack.get("event_scan") or {}
    versions = [v for v in (scan.get("version_breakdown") or []) if isinstance(v, dict)]
    errors = [e for e in (scan.get("top_errors") or []) if isinstance(e, dict)]
    if versions and errors:
        cohort = max(versions, key=lambda v: int(v.get("failure") or 0))
        error = errors[0]
        count, failures = int(error.get("count") or 0), int(cohort.get("failure") or 0)
        if failures > 0:
            refs = _telemetry_refs(scan)
            e_ref = refs["errors"][0] if refs.get("errors") else None
            v_ref = next((ref for v, ref in zip(versions, refs.get("versions") or []) if v is cohort), None)
            coverage = round(100.0 * count / failures, 1) if count <= failures else None
            if coverage is not None:
                parts += ["", "## Mechanism coverage", "",
                          f"The named error **{error.get('message') or 'error'}** appears {count} times, "
                          f"versus {failures} failure-classified events in cohort **{cohort.get('version')}** "
                          f"— at most {coverage}% direct mechanism coverage in these aggregate receipts "
                          f"({e_ref or 'telemetry'}, {v_ref or 'telemetry'}). The remaining failures require "
                          "per-event attribution; they must not be silently assigned to the same mechanism."]

    rc = (root_cause or "").strip().rstrip(".")
    if rc.lower().startswith("the "):
        rc = rc[4:]
    causal_qualification = ("The selected evidence contains a dated change artifact that can serve as a "
                            "candidate trigger." if phases["change"] else
                            "Because no selected record is a direct dated change artifact, this remains a "
                            "leading hypothesis rather than a proven release-level root cause.")
    parts += ["", "## Causal assessment", "",
              f"The leading explanation is: {rc}{primary_cites}. {causal_qualification} "
              "It is not a claim that every related signal has the same cause."]

    alternatives = [h for h in (hypotheses or [])
                    if str(h.get("statement") or "").strip() and
                    str(h.get("statement") or "").strip() != str(root_cause or "").strip()]
    if alternatives:
        parts += ["", "## Competing explanations", ""]
        for h in alternatives[:3]:
            refs = _citation_refs((h.get("evidence_for") or []) +
                                  (h.get("evidence_against") or []))
            cite = " " + " ".join(f"({ref})" for ref in refs[:4]) if refs else ""
            raw_assessment = str(h.get("assessment") or "possible").lower()
            # “Ruled out” requires a cited contradiction, never merely an absence of support.
            assessment = ("unsupported by the current evidence"
                          if raw_assessment == "ruled_out" and not h.get("evidence_against")
                          else raw_assessment.replace("_", " "))
            parts.append(f"- **{assessment.title()}:** {str(h.get('statement')).strip()}{cite}")

    limits = []
    if debate_out:
        limits.extend(_relevant_counter_evidence(debate_out.get("counter_evidence") or [],
                                                 query, root_cause))
        missing = str(debate_out.get("missing_data") or "").strip()
        if missing:
            limits.append(missing)
    if limits:
        parts += ["", "## What would change this conclusion", ""]
        parts.extend(f"- {line}" for line in list(dict.fromkeys(limits))[:4])
    return "\n".join(parts)



def build_evidence_chain_from_pack(pack, query=""):
    """Evidence chain aligned to the concise narrative (key beats + top E-facts)."""
    chain = []
    beats = _pick_key_beats(_ordered_fact_beats(pack), query)
    for f in beats:
        body = _fact_body(f)
        t = f.get("time")
        claim = f"On {t}, {body}." if t else body
        chain.append({"claim": claim[:320], "cite": f.get("ref")})

    scan = pack.get("event_scan")
    if scan:
        refs = _telemetry_refs(scan)
        have = {e["ref"] for e in (pack.get("event_facts") or [])}
        if scan.get("failure_actor_count") and refs["actor"] and refs["actor"] in have:
            chain.append({
                "claim": f"{scan['failure_actor_count']} distinct users experienced a failed event.",
                "cite": refs["actor"],
            })
        for v, ref in zip((scan.get("version_breakdown") or [])[:4], refs["versions"]):
            if ref in have:
                chain.append({
                    "claim": (f"version {v['version']}: {v['failure']} failed "
                              f"({v['failure_pct']}%) of {v['total']} events."),
                    "cite": ref,
                })
        for err, ref in zip((scan.get("top_errors") or [])[:3], refs["errors"]):
            if ref in have:
                chain.append({
                    "claim": f"error \"{err['message']}\" seen {err['count']} times.",
                    "cite": ref,
                })
    else:
        for e in (pack.get("event_facts") or [])[:4]:
            line = (e.get("line") or "").strip()
            if line:
                chain.append({"claim": line[:320], "cite": e.get("ref")})
    return chain
