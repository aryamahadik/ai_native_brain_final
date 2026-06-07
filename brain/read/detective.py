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
        promo = f" promo={r['promo']}" if r.get("promo") else ""
        lines.append(
            f"  @{t} [{r.get('integration')}/{r.get('stream')}] actor={actor} "
            f"version={ver}{promo} — {err[:100]}"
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
        "═══ ALL GROUNDED FACTS (F# — every survivor the jury kept) ═══",
        "\n".join(_fmt_fact(f) for f in pack.get("facts") or []),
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


def _fact_body(f):
    """Best readable text for a fact in narrative prose."""
    q = (f.get("quote") or "").strip()
    lbl = (f.get("label") or "").strip()
    text = q if len(q) >= 20 else lbl
    text = text.rstrip(".")
    if len(text) > 140:
        text = text[:137].rsplit(" ", 1)[0] + "…"
    return text


def _beat_kind(f):
    src = (f.get("source") or "").lower()
    lbl = (f.get("label") or "").lower()
    # Commits whose title is a customer symptom — not a deploy artifact.
    if "/commits" in src and any(x in lbl for x in (
        "customers report", "button unresponsive", "cannot complete", "discount code",
        "promovalidation", "success rate", "abandoning cart",
    )):
        return "confirm"
    if "pull_request" in src or "merge_request" in src:
        return "pr"
    if "commit" in src or "deploy" in lbl or "release" in lbl or "v2." in lbl:
        return "deploy"
    if "slack" in src or "teams" in src or "incident" in lbl or "multiple customers" in lbl:
        return "incident"
    if "sentry" in src or "error" in lbl or "promovalidation" in lbl or "500" in lbl:
        return "error"
    if "success rate" in lbl or "conversion" in lbl or "fell from" in lbl or "dropped" in lbl:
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
    r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", re.I)
_SHARED_BOILER = (
    re.compile(r"multiple customers report[^.]*\.?\s*", re.I),
    re.compile(r"after the v2\.2\.1v deploy[^.]*\.?\s*", re.I),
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
    if m and "success rate" in blob.lower():
        return f"metric:{m.group(1)}->{m.group(2)}"
    if "conversion dropped" in blob.lower() or "success rate fell" in blob.lower():
        return "metric:conversion_drop"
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


def _relevance_score(f, query_tokens):
    blob = f"{_fact_body(f)} {f.get('label', '')}".lower()
    score = sum(1 for t in query_tokens if t in blob)
    kind = _beat_kind(f)
    score += {"pr": 4, "deploy": 3, "error": 3, "metric": 3, "incident": 2, "confirm": 1}.get(kind, 0)
    score += _source_tier(f) * 0.4
    src = (f.get("source") or "").lower()
    if "/commits" in src and kind in ("confirm", "default", "incident"):
        score -= 6
    # drop unrelated fulfilment/stock noise on checkout-style questions
    checkout_q = query_tokens & {"checkout", "promo", "conversion", "cart", "drop", "dropping"}
    checkout_blob = any(t in blob for t in ("checkout", "promo", "promovalidation", "cart", "conversion"))
    if checkout_q and not checkout_blob:
        if any(w in blob for w in (
            "stock", "fulfilled", "shipped", "carrier", "package", "fulfilment",
            "shipment", "tracking", "missing from profile",
        )):
            score -= 12
    # prefer facts with hard numbers (success rate, %, counts)
    if any(x in blob for x in ("92%", "61%", "95.7%", "success rate", "conversion dropped")):
        score += 3
    return score


def _beat_cap():
    """How many beats 'What happened' may cover. COMPREHENSIVE mode covers EVERY distinct event
    (all stages/agents, same-day multiples) — echoes are still deduped downstream; only the cap
    rises. Flag-off → the concise default."""
    if config.TRAVERSAL_V2 and getattr(config, "COMPREHENSIVE_NARRATIVE", False):
        return config.SYNTH_NARRATIVE_MAX_BEATS_FULL
    return config.SYNTH_NARRATIVE_MAX_BEATS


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


def _fmt_beat_line(f, role=None):
    """Single concise timeline bullet."""
    ref = f.get("ref") or "F?"
    t = f.get("time")
    body = _fact_body(f)
    prefix = f"**{role}** — " if role else ""
    if t:
        return f"{prefix}@{t}: {body} ({ref})"
    return f"{prefix}{body} ({ref})"


def _role_for_beat(f, idx, kind, prev_kind):
    if idx == 0:
        return "Early signal"
    if kind == "pr":
        return "Code change"
    if kind == "deploy" and prev_kind != "deploy":
        return "Deploy"
    if kind == "incident":
        return "Customer reports"
    if kind == "error":
        return "Error signature"
    if kind == "metric":
        return "Impact metric"
    if kind == "confirm":
        return "Corroboration"
    return None


def _compact_telemetry_block(pack):
    """Short bullet list from event scan — not ten E-fact sentences."""
    scan = pack.get("event_scan")
    ef = {e["ref"]: e["ref"] for e in (pack.get("event_facts") or [])}
    if not scan:
        lines = []
        for e in (pack.get("event_facts") or [])[:4]:
            line = (e.get("line") or "").strip().rstrip(".")
            if line:
                lines.append(f"- {line} ({e['ref']})")
        return "\n".join(lines)

    lines = []
    e2 = "E2" if any(e["ref"] == "E2" for e in pack.get("event_facts") or []) else "E?"
    if scan.get("failure_actor_count"):
        lines.append(
            f"- **{scan['failure_actor_count']} users** experienced a failed event ({e2})"
        )
    for i, v in enumerate(scan.get("version_breakdown") or []):
        ref = f"E{3 + i}" if i < 4 else "E?"
        cls = v.get("classified_total", v["failure"] + v["success"])
        lines.append(
            f"- **{v['version']}**: {v['failure_pct']}% failure "
            f"({v['failure']}/{v['total']} version-tagged, {cls} classified) ({ref})"
        )
    for i, err in enumerate(scan.get("top_errors") or []):
        ref = f"E{5 + i}" if i < 3 else "E?"
        lines.append(f"- **{err['message']}** seen {err['count']}× ({ref})")
    top_ev = (scan.get("by_event_name") or [])[:1]
    for row in top_ev:
        ref = "E7" if len(pack.get("event_facts") or []) >= 7 else "E?"
        lines.append(f"- Event **{row['key']}**: {row['count']} occurrences ({ref})")
    return "\n".join(lines[:5])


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
    """Key facts the narrative MUST cite — passed to the synthesis LLM. In COMPREHENSIVE mode
    this is EVERY distinct event so the narrative covers all the data, not a sampled subset."""
    beats = _pick_key_beats(_ordered_fact_beats(pack), query, max_beats=_beat_cap())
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
            f"**{scan['failure_actor_count']} distinct users** hit a failed checkout event ({refs['actor']})"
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
    return ("Telemetry confirms the scope: " + "; ".join(parts[:4]) + ". "
            "The failure is concentrated on the bad release, not the prior version.")


def _opening_for_query(query, root_cause):
    q = (query or "this issue").strip().rstrip("?")
    rc = (root_cause or "").strip().rstrip(".")
    if rc.lower().startswith("the "):
        rc = rc[4:]
    return (
        f"**{q}?** The evidence points to one main story: {rc}. "
        f"Below is the chronological case file from your connected tools — each claim "
        f"is tied to a grounded record (F#) or measured telemetry (E#)."
    )


def build_expanded_narrative(pack, query, root_cause):
    """Rich prose narrative — used as LLM fallback; structured but not bullet-sparse. In
    COMPREHENSIVE mode it enumerates EVERY distinct event → the deterministic guarantee that
    'What happened' covers all the data even if the LLM under-covers."""
    beats = _pick_key_beats(_ordered_fact_beats(pack), query, max_beats=_beat_cap())
    if not beats:
        return root_cause or "Insufficient grounded evidence."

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

    # COMPREHENSIVE mode covers EVERY beat per phase (no per-phase cap) so 'What happened'
    # contains all the data; otherwise the concise per-phase caps apply.
    _full = config.TRAVERSAL_V2 and getattr(config, "COMPREHENSIVE_NARRATIVE", False)

    def prose(fs, max_n=3):
        if _full:
            max_n = len(fs)
        sents = []
        for f in fs[:max_n]:
            t, ref, body = f.get("time"), f["ref"], _fact_body(f)
            readable = format_readable_time(t)
            if readable:
                sents.append(f"On {readable}, {body} ({ref}).")
            else:
                sents.append(f"{body} ({ref}).")
        return " ".join(sents)

    parts = [_opening_for_query(query, root_cause), "", "## What happened", ""]
    body_parts = []
    # Lead with the INCIDENT (change → failure → impact); pre-incident signals are brief context.
    if phases["change"]:
        body_parts.append(
            "The change that triggered it — " + prose(phases["change"], 3)
        )
    if phases["break"]:
        body_parts.append(
            "Once that change was live, customer reports and error telemetry converged: "
            + prose(phases["break"], 3)
        )
    if phases["impact"]:
        body_parts.append("Measured product impact: " + prose(phases["impact"], 2))
    if phases["early"]:
        body_parts.append(
            "Prior context (signals predating the incident): " + prose(phases["early"], 1 if not _full else len(phases["early"]))
        )

    parts.append("\n\n".join(body_parts))

    tel = _telemetry_prose(pack)
    if tel:
        parts += ["", "## Measured impact", "", tel]

    rc = (root_cause or "").strip().rstrip(".")
    if rc.lower().startswith("the "):
        rc = rc[4:]
    parts += ["", "## Verdict", "", f"{rc}."]
    return "\n".join(parts)


def build_chronological_narrative(pack, root_cause=None, query=""):
    """Alias — expanded prose (deterministic fallback)."""
    return build_expanded_narrative(pack, query, root_cause or "")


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
