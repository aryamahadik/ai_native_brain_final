"""brain.read.investigator_findings — DETERMINISTIC pre-synthesis findings that make a
model-agnostic investigation converge on world-class reasoning.

Motivation
==========
Real ground-truth audit (2026-07-14): DeepSeek V4 Flash and Nemotron 3 Ultra both correctly
identified a v2.2.1v regression → validatePromoCode → PromoValidationError, but they diverged on
three specific behaviors:

  1. **Prior-context detection** — Nemotron auto-noticed 3 April-19 Jira records with a related
     but distinct promo-code issue predating the incident by a month. DeepSeek missed them.
  2. **Off-scope anomaly detection** — Neither model noticed that the "F32" pre-trigger record
     ("checkouts dropping after 2.2.1v" @ May 16) was a github issue on the personal repo
     `aryamahadik/YT-Video-Downloader` (issue #1, no labels, empty state) — synthetic seed
     data, not a genuine pre-deploy report. Both models treated it as authoritative.
  3. **Telemetry M/E-line inconsistency** — Nemotron caught a real disagreement between the
     measure-stage M-lines (only v2.2.0 in the incident window) and the event_scan E-lines
     (v2.2.1V failures). DeepSeek missed it.

The lesson: model rigor is not reproducible. If we want CONSISTENT world-class investigations
(Claude-Code caliber), we must PRE-COMPUTE these sharp findings deterministically and inject
them into the evidence pack — so every model sees them without having to think of them.

This module is pure, side-effect-free, dependency-light. It runs BEFORE R10 synthesis and
attaches an `investigator_findings` block to the pack that the synth prompt exposes verbatim.

Functions
---------
- ``detect_anomalies(facts, event_scan)``  → per-fact anomaly annotations
- ``detect_prior_context(kg, query, event_scan)`` → similar-mechanism records outside the window
- ``check_telemetry_consistency(event_scan, measured_lines)`` → M/E-line diff
- ``build_findings_block(pack, r8)`` → assemble all three into a text block for the synth prompt
"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone


# ── shared helpers ──────────────────────────────────────────────────────────────
_ISO_RX = re.compile(r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?)")


def _parse_iso(s):
    if not s:
        return None
    m = _ISO_RX.search(str(s))
    if not m:
        return None
    t = m.group(1).replace("T", " ").replace("Z", "").strip()
    try:
        # accept "YYYY-MM-DD HH:MM" or "…:MM:SS"
        fmt = "%Y-%m-%d %H:%M:%S" if len(t) >= 19 else "%Y-%m-%d %H:%M"
        return datetime.strptime(t[:19] if len(t) >= 19 else t[:16], fmt).replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _incident_window(event_scan):
    """Best-effort incident window from event_scan sample failures. Returns (start, end) or None."""
    if not event_scan:
        return None
    samples = event_scan.get("sample_failures") or []
    times = []
    for s in samples[:200]:
        t = _parse_iso(s.get("time") or s.get("timestamp"))
        if t:
            times.append(t)
    if not times:
        return None
    times.sort()
    return (times[0], times[-1])


# ── 1. anomaly detection (per-fact) ─────────────────────────────────────────────
_PERSONAL_REPO_RX = re.compile(r"github\.com/([\w.-]+)/([\w.-]+)")
_KNOWN_UNRELATED_REPO_HINTS = (
    "video-downloader", "personal-", "-test", "-playground", "-sandbox",
    "-experiments", "hello-world", "todo", "learn-",
)


def _repo_from_fact(fact):
    """Extract a github repo path from any URL-carrying fact field, or None."""
    for k in ("url", "html_url", "source_url", "link"):
        v = fact.get(k)
        if v:
            m = _PERSONAL_REPO_RX.search(str(v))
            if m:
                return f"{m.group(1)}/{m.group(2)}"
    blob = str(fact.get("label") or "") + " " + str(fact.get("quote") or "")
    m = _PERSONAL_REPO_RX.search(blob)
    return f"{m.group(1)}/{m.group(2)}" if m else None


def _looks_off_scope_repo(repo, product_repo_hints=None):
    """True when the repo path hints at a personal / test / unrelated project. `product_repo_hints`
    is an optional whitelist of known product-repo substrings; when supplied, anything NOT matching
    is treated as off-scope. When absent, a small denylist of common personal-repo naming patterns
    is used — conservative, only flags clear personal-project fingerprints."""
    if not repo:
        return False
    r = repo.lower()
    if product_repo_hints:
        return not any(h.lower() in r for h in product_repo_hints)
    return any(hint in r for hint in _KNOWN_UNRELATED_REPO_HINTS)


def detect_anomalies(facts, event_scan, product_repo_hints=None):
    """Per-fact anomaly annotations. Returns a list of {ref, kind, note} dicts — one per anomaly.
    A fact may accumulate multiple annotations. Anomaly kinds:

    - ``off_scope_repo``  : github URL points at a personal / test / unrelated repo (the F32 bug)
    - ``pre_trigger``      : fact timestamp is > 3 days BEFORE the incident sample-window start
    - ``post_incident``    : fact timestamp is > 30 days AFTER the incident window end
    - ``isolated_source``  : only fact of its integration inside the incident window (no corroboration)

    Deterministic + fast (no LLM, no DB); operates on the pack that R10 will read anyway."""
    out = []
    win = _incident_window(event_scan)
    win_start = win[0] if win else None
    win_end = win[1] if win else None
    per_integration_in_window = defaultdict(int)
    if win_start:
        for f in facts:
            ft = _parse_iso(f.get("time"))
            if ft and win_start - timedelta(days=1) <= ft <= win_end + timedelta(days=1):
                integ = f.get("source", "").split("/")[0]
                if integ:
                    per_integration_in_window[integ] += 1
    for f in facts:
        ref = f.get("ref")
        if not ref:
            continue
        # off-scope repo
        repo = _repo_from_fact(f)
        if repo and _looks_off_scope_repo(repo, product_repo_hints):
            out.append({"ref": ref, "kind": "off_scope_repo",
                        "note": f"github repo {repo!r} looks like a personal / test project — not "
                                "the workspace's product code. Treat as low-weight or synthetic; "
                                "do not cite as authoritative pre-incident signal."})
        # timestamp anomalies
        ft = _parse_iso(f.get("time"))
        if ft and win_start and ft < win_start - timedelta(days=3):
            days = int((win_start - ft).days)
            out.append({"ref": ref, "kind": "pre_trigger",
                        "note": f"dated {days} days BEFORE the first observed incident event — "
                                f"the trigger cannot explain a record that predates it; either the "
                                f"record is misdated / seed data, or documents a distinct earlier "
                                f"issue that should be adjudicated separately (not silently merged)."})
        if ft and win_end and ft > win_end + timedelta(days=30):
            days = int((ft - win_end).days)
            out.append({"ref": ref, "kind": "post_incident",
                        "note": f"dated {days} days AFTER the incident cluster ends — likely unrelated."})
        # isolated source (single fact from its integration inside the window)
        integ = f.get("source", "").split("/")[0]
        if win_start and ft and win_start - timedelta(days=1) <= ft <= win_end + timedelta(days=1) \
                and per_integration_in_window.get(integ, 0) == 1:
            out.append({"ref": ref, "kind": "isolated_source",
                        "note": f"only {integ!r} record in the incident window — no corroboration "
                                f"from other records on that source."})
    return out


# ── 2. prior context (similar mechanism, outside window) ────────────────────────
_MECHANISM_STOP = {"the", "a", "an", "of", "to", "in", "on", "at", "for", "and", "or", "is", "was",
                   "are", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
                   "will", "would", "should", "could", "may", "might", "must", "can", "shall",
                   "this", "that", "these", "those", "with", "from", "by", "as", "if", "not",
                   "our", "your", "their", "its", "why", "what", "how", "when", "which", "who",
                   "where", "there", "here", "tell", "please", "help"}
# Deliberately NOT in stopwords: 'checkout', 'signup', 'login', 'api', 'payment' etc — these
# ARE the domain-anchor words for prior-context detection. Removing them made the matcher
# require the whole query verbatim ('checkouts dropping') and miss related-mechanism records
# on the same surface (e.g. April-19 'promo codes fail to apply at checkout').


def _stem(w):
    """Very lightweight stem — trim common plural/-ing/-ed endings so 'checkouts' matches
    'checkout', 'dropping' matches 'drop'. Not linguistically perfect; deliberately narrow so
    prior-context matching finds records like 'checkout promo failed' when the query is
    'why are checkouts dropping'."""
    for suf in ("ping", "ing", "ed", "es", "s"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)]
    return w


def _mechanism_keywords(query, event_scan):
    """Extract keyword ANCHORS used to search for similar-mechanism records outside the incident
    window. Returns two lists: (mechanism_kws, domain_kws). A prior-context match needs AT LEAST
    ONE mechanism keyword (typically the named error / verb the current incident revolves around)
    AND AT LEAST ONE domain keyword (the surface the incident lives on). Stemmed so plurals match."""
    # DOMAIN — words the user asked about, verbs/nouns from the question
    words = re.findall(r"[a-zA-Z][a-zA-Z0-9_-]{3,}", (query or "").lower())
    domain = [_stem(w) for w in words if w not in _MECHANISM_STOP][:4]
    # MECHANISM — the top named error / signature from telemetry (strongest anchor).
    # Split camelCase / PascalCase / snake_case into individual tokens too, so a
    # "PromoValidationError" surfaces the components ['promo','validation','error'] that will
    # match earlier records worded differently ("promo codes fail to apply").
    mech = []
    for e in ((event_scan or {}).get("top_errors") or [])[:3]:
        if isinstance(e, dict) and e.get("message"):
            msg = str(e["message"])
            # split camelCase: "PromoValidationError" → "Promo Validation Error"
            split = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=\d)|_+", " ", msg)
            ew = re.findall(r"[a-zA-Z][a-zA-Z0-9-]{3,}", split.lower())
            mech += [_stem(w) for w in ew if w not in _MECHANISM_STOP][:4]
    # dedupe within each list, keep order
    def _uniq(xs):
        seen, out = set(), []
        for x in xs:
            if x not in seen:
                seen.add(x)
                out.append(x)
        return out
    return _uniq(mech)[:5], _uniq(domain)[:4]


def detect_prior_context(kg, query, event_scan, max_records=6):
    """Find records mentioning the mechanism keywords but dated OUTSIDE the incident window. These
    are 'prior context' — pre-existing issues on the same surface that predate the current incident
    and could explain background noise or point at a longer history the current investigation
    should acknowledge. Returns [{time, source, snippet, distance_days}], newest-first.

    Fails soft: any KG access error → empty list (never crashes synth). Best-effort — a small
    sample; the goal is 'do not miss what a sharp reviewer would notice', not exhaustive."""
    if not kg or not event_scan:
        return []
    mech_kws, domain_kws = _mechanism_keywords(query, event_scan)
    if not (mech_kws or domain_kws):
        return []
    win = _incident_window(event_scan)
    if not win:
        return []
    win_start, win_end = win
    pre_cutoff = win_start - timedelta(days=7)
    post_cutoff = win_end + timedelta(days=30)
    # Best-effort: scan KG's own in-memory signal store when available (no DB round-trip)
    signals = getattr(kg, "signals", None) or {}
    hits = []
    for sid, s in list(signals.items())[:20000]:
        text = str(s.get("normalized_text") or "").lower()
        if not text:
            continue
        sf = str(s.get("structured_fields") or "").lower()
        blob = text + " " + sf
        # NEW matcher: at least ONE mechanism keyword AND at least ONE domain keyword must appear.
        # Uses stemmed keywords so 'checkouts'/'checkout' both match, 'dropping'/'drop' both match.
        # The mech-required clause is what filters out unrelated topical noise (a random 'checkout'
        # mention with no mechanism overlap doesn't qualify).
        if mech_kws and not any(k in blob for k in mech_kws):
            continue
        if domain_kws and not any(k in blob for k in domain_kws):
            continue
        try:
            ts = getattr(kg, "signal_timestamp", lambda _x: None)(sid)
        except Exception:
            ts = None
        if not ts:
            continue
        if not isinstance(ts, datetime):
            continue
        # only OUTSIDE the incident window
        if pre_cutoff <= ts <= post_cutoff:
            continue
        distance = (win_start - ts).days if ts < win_start else (ts - win_end).days
        hits.append({
            "time": ts.isoformat()[:19],
            "source": f"{s.get('integration','?')}/{s.get('stream','?')}",
            "snippet": text[:120],
            "distance_days": distance,
            "direction": "before" if ts < win_start else "after",
        })
    hits.sort(key=lambda h: (h["distance_days"], h["time"]))
    return hits[:max_records]


# ── 3. telemetry M/E-line consistency ───────────────────────────────────────────
_ME_INTEG_RX = re.compile(r"\b(amplitude|mixpanel|posthog|stripe|datadog|sentry|newrelic|braze)\b", re.I)
_ME_COUNT_RX = re.compile(r"\b(\d{1,7})\s*(events?|records?|failures?|rows?|total)?\b", re.I)


def check_telemetry_consistency(event_scan, measured_lines):
    """Compare M-lines (measure-stage, per-window counts) vs E-lines (event_scan aggregates) for
    the same integration. Returns a list of {integration, m_view, e_view, note} where the two
    views materially disagree. Materiality = one view is 0 and the other is >10, OR the two
    non-zero counts differ by >2x.

    This deliberately mirrors what a rigorous auditor would spot manually (Nemotron caught it,
    DeepSeek missed it) — surfacing it as a first-class finding so both models see it."""
    if not measured_lines or not event_scan:
        return []
    per_m = defaultdict(int)                # per-integration total from M-lines
    for line in measured_lines:
        integ_m = _ME_INTEG_RX.search(line or "")
        if not integ_m:
            continue
        cnt_m = _ME_COUNT_RX.search(line or "")
        if not cnt_m:
            continue
        integ = integ_m.group(1).lower()
        try:
            per_m[integ] += int(cnt_m.group(1))
        except Exception:
            continue
    by_ix = {}
    for x in (event_scan.get("by_integration_outcome") or []):
        if isinstance(x, dict) and x.get("integration"):
            by_ix[str(x["integration"]).lower()] = (int(x.get("failure") or 0)
                                                     + int(x.get("success") or 0)
                                                     + int(x.get("neutral") or 0))
    findings = []
    for integ, m_count in per_m.items():
        e_count = by_ix.get(integ, 0)
        material = (e_count == 0 and m_count > 10) or (m_count == 0 and e_count > 10) \
                   or (min(m_count, e_count) > 0
                       and max(m_count, e_count) / max(1, min(m_count, e_count)) > 2.0)
        if material:
            findings.append({
                "integration": integ, "m_view": m_count, "e_view": e_count,
                "note": (f"measure-stage window count for {integ!r} = {m_count} but event_scan "
                         f"aggregate = {e_count} — the two counts disagree. Likely a window / "
                         f"version-tagging boundary mismatch; do not silently reconcile — flag it.")
            })
    return findings


# ── 4. assemble the findings block for the synth prompt ─────────────────────────
def build_findings_block(pack, r8, kg=None, query="", product_repo_hints=None):
    """The one text block the R10 synthesizer sees. Compact, prefixed with a directive so the model
    treats it as ground truth (deterministic pre-checks the framework did on its behalf)."""
    facts = (pack or {}).get("facts") or []
    event_scan = (pack or {}).get("event_scan") or {}
    measured = (pack or {}).get("measured") or []
    anomalies = detect_anomalies(facts, event_scan, product_repo_hints=product_repo_hints)
    prior = detect_prior_context(kg, query, event_scan) if kg else []
    inconsist = check_telemetry_consistency(event_scan, measured)
    if not (anomalies or prior or inconsist):
        return ""                        # nothing to add → keep the prompt clean
    lines = [
        "═══ AUTO-DETECTED INVESTIGATOR FINDINGS (framework-computed, treat as ground truth) ═══",
        "These deterministic pre-checks ran on the evidence pack BEFORE you saw it. Address each",
        "one relevantly in your answer — do NOT ignore them; they exist because a rigorous",
        "reviewer would catch them. Use their notes to calibrate confidence and framing.",
        "",
    ]
    if anomalies:
        lines.append("• EVIDENCE ANOMALIES (per-record flags):")
        seen_ref = set()
        for a in anomalies[:12]:
            k = (a["ref"], a["kind"])
            if k in seen_ref:
                continue
            seen_ref.add(k)
            lines.append(f"  – ({a['ref']}) [{a['kind']}] {a['note']}")
        lines.append("")
    if prior:
        lines.append("• PRIOR CONTEXT (records outside the incident window that share the mechanism):")
        for p in prior[:6]:
            arrow = "predates" if p["direction"] == "before" else "postdates"
            lines.append(f"  – @{p['time']} [{p['source']}] {arrow} incident by {p['distance_days']}d: "
                         f"{p['snippet'][:110]}")
        lines.append("  → Adjudicate: are these the SAME mechanism (upgrade to related history) or")
        lines.append("    a DIFFERENT failure mode on the same surface (report as background only)?")
        lines.append("")
    if inconsist:
        lines.append("• TELEMETRY M/E-LINE INCONSISTENCIES (measure-stage vs event_scan disagree):")
        for f in inconsist[:6]:
            lines.append(f"  – {f['integration']}: M-line={f['m_view']}, E-line={f['e_view']} → {f['note']}")
        lines.append("")
    return "\n".join(lines)
