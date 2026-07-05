"""act.sentry_gate — the REAL-Sentry verifying-gate brain (high-accuracy error → task attribution).

After a Tech task merges it enters the Verifying gate with a soak window. This module reads the
workspace's ALREADY-INGESTED Sentry errors and attributes them to the task's merged change with a
weighted, provenance-carrying model — so a genuine regression auto-files a sub-bug (via the existing
auto-bug loop) while pre-existing / unrelated / resolved errors are honestly excluded. Read-only:
every candidate carries a real `signal_id` + the Sentry permalink; nothing is invented.

────────────────────────────────────────────────────────────────────────────────────────────────
DB RULE (LOAD-BEARING). Sentry data lives in the workspace **KG** database (`active_kg_db()`),
in `signal_clean` (integration='sentry'). We read it ONLY via `arcade.query_on(kg_db, …)` with the
kg_db captured synchronously in the request/tick context. We NEVER call the bare
`evidence_tools.count()/arcade.query()` — those target the process-global `BRAIN_DB` (atmos_kg) and
would read the WRONG workspace. `structured_fields` is a JSON STRING (per §0h) → we parse+flatten it
in Python; all values used are real parsed field values.
────────────────────────────────────────────────────────────────────────────────────────────────

Attribution model (see `score_issue`). Signals, descending trust:
  • task_ref (act-xxxxx) literally in the issue text        — the exact-reference convention
  • merge/commit SHA literally in the issue text            — the literal deploy
  • release==task.version + issue in that release's project — the deploy this task shipped
  • task.version string appears in the issue text           — the issue names the deploy
  • service/project token overlap (checkout ↔ checkout-svc) — same subsystem (ranks, doesn't assert)
  • firstSeen inside the DEPLOY window                      — appeared right after the change
  • unhandled / error|fatal level                           — real production impact
  • volume (count ≥ min)                                    — not a one-off
Hard vetoes: resolved/ignored/muted (already handled); pre-existing (firstSeen < deploy anchor)
UNLESS an explicit reference (task_ref/commit/version-in-text/release) attributes it anyway — an
error that literally names the deploy belongs to it regardless of the raw timestamp heuristic.

KEY CORRECTNESS CHOICE — the DEPLOY ANCHOR. The soak/pre-existing window is anchored to the ACTUAL
deploy, not the tool's click time: if the task's version matches a Sentry release we use that
release's `dateReleased`; else `git.merged_at`; else the gate's `entered_at`. This is both more
correct (attribution is relative to the deploy) and robust to backfilled/imported error data.
"""
import os
import re
from datetime import datetime, timezone, timedelta

from brain import arcade

# ── knobs (nothing hardcoded per-integration; all env-overridable) ───────────────────────────────
def _envf(name, default):
    try:
        return float(os.environ.get(name, default))
    except Exception:
        return float(default)


def _envi(name, default):
    try:
        return int(os.environ.get(name, default))
    except Exception:
        return int(default)


WATCH_HOURS = _envi("ACT_SENTRY_WATCH_HOURS", 24)          # soak/attribution window length
SCAN_CAP = _envi("ACT_SENTRY_SCAN_CAP", 5000)              # max Sentry rows scanned per pass
MIN_COUNT = _envi("ACT_SENTRY_MIN_COUNT", 1)               # ignore issues seen fewer than this
STRONG = _envf("ACT_SENTRY_STRONG", 0.60)                  # ≥ → auto-file a bug
MEDIUM = _envf("ACT_SENTRY_MEDIUM", 0.35)                  # ≥ → surface for review (one-click file)
WEAK = _envf("ACT_SENTRY_WEAK", 0.15)                      # ≥ → surface as "possibly related"
MAX_FILE = _envi("ACT_SENTRY_MAX_FILE", 3)                 # cap auto-filed bugs per scan (anti-storm; rest→review)

# weights — descending trust (mirror §5 grounded-edge doctrine)
W_TASKREF = _envf("ACT_SENTRY_W_TASKREF", 0.50)
W_COMMIT = _envf("ACT_SENTRY_W_COMMIT", 0.45)
W_RELEASE = _envf("ACT_SENTRY_W_RELEASE", 0.35)
W_VERSION_TEXT = _envf("ACT_SENTRY_W_VERSION", 0.30)
W_SERVICE = _envf("ACT_SENTRY_W_SERVICE", 0.15)
W_WINDOW = _envf("ACT_SENTRY_W_WINDOW", 0.20)
W_REGRESSION = _envf("ACT_SENTRY_W_REGRESSION", 0.12)  # Sentry's OWN regression flag (substatus=regressed)
W_UNHANDLED = _envf("ACT_SENTRY_W_UNHANDLED", 0.10)
W_VOLUME = _envf("ACT_SENTRY_W_VOLUME", 0.05)
WINDOW_GRACE_MIN = _envi("ACT_SENTRY_WINDOW_GRACE_MIN", 15)  # absorb clock/ingestion skew before the deploy
USERS_SEVERE = _envi("ACT_SENTRY_USERS_SEVERE", 25)         # userCount ≥ → a second severity bump

# statuses a human already adjudicated → never a NEW auto-bug (research: don't re-file on these)
_VETO_STATUS = {"resolved", "ignored", "muted", "archived", "resolvedinnextrelease"}

# an explicit-reference match immunizes an issue against the pre-existing-time veto
_EXPLICIT_KEYS = {"task_ref", "commit", "version_text", "release"}

_TASKREF_RX = re.compile(r"act-[0-9a-f]{4,8}", re.I)
_HEX_RX = re.compile(r"\b[0-9a-f]{7,40}\b")            # git commit SHAs (short 7-char … full 40-char)
_TOKEN_RX = re.compile(r"[a-z0-9]+")
_STOP = {"the", "and", "for", "with", "svc", "service", "api", "app", "web", "prod", "error",
         "issue", "bug", "fix", "task", "checkout", "test", "null", "none"}
# NOTE: 'checkout' is intentionally NOT dropped as a service token below — see _service_tokens.
_STOP_SERVICE = {"the", "and", "for", "with", "svc", "service", "api", "app", "web", "prod",
                 "error", "issue", "bug", "fix", "task", "test", "null", "none", "www", "com"}


# ── tiny pure helpers (inlined to keep this module dependency-light: only brain.arcade) ───────────
def _now_dt():
    return datetime.now(timezone.utc)


def _parse_sf(raw):
    """structured_fields is a JSON STRING in ArcadeDB → parse to a dict."""
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip().startswith("{"):
        try:
            import json
            return json.loads(raw)
        except Exception:
            return {}
    return {}


def _flatten(obj, out=None, prefix="", depth=0):
    if out is None:
        out = {}
    if depth > 4 or obj is None:
        return out
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, (dict, list)):
                _flatten(v, out, key, depth + 1)
            else:
                out[key] = v
    elif isinstance(obj, list):
        for i, v in enumerate(obj[:8]):
            _flatten(v, out, f"{prefix}[{i}]", depth + 1)
    return out


_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?")


def _to_ts(v):
    """ISO string / epoch → aware UTC datetime, or None."""
    try:
        if isinstance(v, (int, float)) and 1e9 < float(v) < 4e12:
            sec = float(v) / (1000.0 if float(v) > 1e11 else 1.0)
            return datetime.fromtimestamp(sec, tz=timezone.utc)
        if isinstance(v, str) and _ISO.match(v.strip()):
            s = v.strip().replace("Z", "+00:00")
            dt = datetime.fromisoformat(s[:32] if "+" in s[:32] else s[:26])
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None
    return None


def _ci(v):
    """count is stored as a STRING ('279') → coerce to int, else 0."""
    try:
        return int(float(str(v).replace(",", "").strip()))
    except Exception:
        return 0


def _leaf(flat, *leafnames):
    """First value in a flattened dict whose leaf (last dotted segment) is one of `leafnames`."""
    want = {n.lower() for n in leafnames}
    for k, v in flat.items():
        if k.split(".")[-1].lower() in want and v not in (None, ""):
            return v
    return ""


def _esc_val(s):
    """Neutralize quote/backslash/control chars for a safe inline LIKE literal (SELECT-only)."""
    out = str(s).replace("\\", "").replace("'", "").replace('"', "")
    return "".join(ch for ch in out if ch >= " ").strip()


def _tokens(s):
    return {t for t in _TOKEN_RX.findall((s or "").lower()) if len(t) >= 4 and t not in _STOP}


def _bounded(needle, haystack):
    """True iff `needle` occurs in `haystack` on alnum boundaries — NOT inside a larger token. Prevents
    a task_ref like 'act-4f9a2' from matching inside 'contact-4f9a2001'/'react-4f9a2' (false attribution)."""
    if not needle:
        return False
    return re.search(rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])", haystack, re.I) is not None


def _service_tokens(s):
    """Significant subsystem tokens (keep 'checkout'-style domain words; also split culprit paths)."""
    return {t for t in _TOKEN_RX.findall((s or "").lower()) if len(t) >= 4 and t not in _STOP_SERVICE}


# ── Sentry corpus reads (workspace KG, via query_on) ─────────────────────────────────────────────
def has_sentry(kg_db):
    """True iff the active workspace's KG has any ingested Sentry issue rows."""
    try:
        rows = arcade.query_on(kg_db,
            "SELECT count(*) AS n FROM signal_clean WHERE integration = 'sentry' AND stream = 'issues'")
        return bool(rows) and _ci(rows[0].get("n")) > 0
    except Exception:
        return False


def load_releases(kg_db):
    """{version_lower: {version, released: dt|None, projects: set(slug)}} from the Sentry releases stream."""
    out = {}
    try:
        rows = arcade.query_on(kg_db,
            "SELECT structured_fields FROM signal_clean WHERE integration = 'sentry' "
            "AND stream = 'releases' LIMIT 2000")
    except Exception:
        return out
    for r in rows or []:
        flat = _flatten(_parse_sf(r.get("structured_fields")))
        ver = str(_leaf(flat, "version", "shortVersion") or "").strip()
        if not ver:
            continue
        released = _to_ts(_leaf(flat, "dateReleased", "dateCreated"))
        projs = {str(v).strip().lower() for k, v in flat.items()
                 if k.split(".")[-1].lower() == "slug" and str(v).strip()}
        cur = out.setdefault(ver.lower(),
                             {"version": ver, "released": released, "projects": set(), "commit_count": 0})
        cur["projects"] |= projs
        cur["commit_count"] = max(cur["commit_count"], _ci(_leaf(flat, "commitCount")))
        if released and (not cur["released"] or released < cur["released"]):
            cur["released"] = released
    return out


def candidate_rows(kg_db, t):
    """Sentry ISSUE rows to score. Narrows server-side by version/task_ref when possible (else scans,
    capped). Returns [{signal_id, flat}]. All reads via query_on → the CORRECT workspace KG."""
    ver = _esc_val((t.get("version") or "").strip())
    ref = _esc_val((t.get("task_ref") or "").strip())
    narrow = []
    if ver:
        narrow.append(f"structured_fields LIKE '%{ver}%'")
    if ref:
        narrow.append(f"normalized_text LIKE '%{ref}%'")
        narrow.append(f"structured_fields LIKE '%{ref}%'")
    where = "integration = 'sentry' AND stream = 'issues'"
    if narrow:
        # narrowed set is a superset of true matches for the strong anchors; we still fall back to a
        # full scan (below) so service/time-only matches aren't missed on a small corpus.
        pass
    try:
        rows = arcade.query_on(kg_db,
            f"SELECT signal_id, normalized_text, structured_fields FROM signal_clean "
            f"WHERE {where} LIMIT {SCAN_CAP}")
    except Exception:
        return []
    out = []
    for r in rows or []:
        flat = _flatten(_parse_sf(r.get("structured_fields")))
        flat["_normalized_text"] = r.get("normalized_text") or ""
        out.append({"signal_id": r.get("signal_id"), "flat": flat})
    return out


# ── the deploy anchor (the crux of correct attribution) ──────────────────────────────────────────
def deploy_anchor(t, releases):
    """(anchor_dt|None, source, matched_release|None). Anchors the soak/pre-existing window to the
    ACTUAL deploy: a matching Sentry release's dateReleased → git.merged_at → gate.entered_at."""
    ver = (t.get("version") or "").strip().lower()
    rel = releases.get(ver) if ver else None
    if rel and rel.get("released"):
        return rel["released"], "release", rel
    g = t.get("git") or {}
    gate = t.get("gate") or {}
    ma = _to_ts((gate.get("sentry") or {}).get("merged_at")) or _to_ts(g.get("merged_at"))
    if ma:
        return ma, "merge", rel
    ea = _to_ts(gate.get("entered_at"))
    return ea, "gate", rel


# ── the scorer ───────────────────────────────────────────────────────────────────────────────────
def score_issue(t, flat, releases, anchor):
    """Score one Sentry issue vs task `t`. Returns a receipt dict:
    {score, tier, matched_keys, veto, veto_reason, tie, title, culprit, count, status, level,
     unhandled, first_seen, project, permalink}."""
    anchor_dt, anchor_src, matched_rel = anchor

    title = str(_leaf(flat, "title") or "")
    culprit = str(_leaf(flat, "culprit", "transaction") or "")
    mvalue = str(_leaf(flat, "value") or "")          # metadata.value
    status = str(_leaf(flat, "status") or "").lower()
    level = str(_leaf(flat, "level") or "").lower()
    substatus = str(_leaf(flat, "substatus") or "").lower()
    unhandled_raw = _leaf(flat, "isUnhandled", "unhandled")
    unhandled = (unhandled_raw is True or str(unhandled_raw).lower() == "true") or level in ("error", "fatal")
    count = _ci(_leaf(flat, "count", "timesSeen"))
    project = str(_leaf(flat, "slug") or _leaf(flat, "name") or "")
    permalink = str(_leaf(flat, "permalink") or "")
    first_seen = _to_ts(_leaf(flat, "firstSeen"))
    last_seen = _to_ts(_leaf(flat, "lastSeen"))
    haystack = " ".join((title, culprit, mvalue, flat.get("_normalized_text", ""))).lower()

    user_count = _ci(_leaf(flat, "userCount", "userCount"))
    regressed = substatus == "regressed"
    escalating = substatus == "escalating"
    matched, score = [], 0.0

    # hard vetoes first (already-handled) — a resolved/muted/ignored issue is not a NEW regression.
    # (A genuine regression flips status BACK to unresolved+substatus=regressed, so it isn't vetoed here.)
    if status in _VETO_STATUS:
        return {"score": 0.0, "tier": "ignore", "matched_keys": [], "veto": True,
                "veto_reason": f"already {status}", "tie": "none", "title": title, "culprit": culprit,
                "count": count, "user_count": user_count, "status": status, "substatus": substatus,
                "level": level, "unhandled": unhandled, "first_seen": _iso(first_seen),
                "project": project, "permalink": permalink}

    # explicit references (immunize against the time veto) — WORD-BOUNDED so 'act-4f9a2' can't match
    # inside an unrelated token like 'contact-4f9a2001' or a webpack hash (would be a false regression).
    ref = (t.get("task_ref") or "").strip().lower()
    if _bounded(ref, haystack):
        score += W_TASKREF; matched.append("task_ref")
    # commit match: an error whose text carries one of the task's commit SHAs → commit-confirmed. SHAs are
    # referenced SHORT (7-char) in release tags / suspect-commit text, so match prefix-either-direction
    # against the hex tokens in the issue text (not a brittle full-string substring).
    g = t.get("git") or {}
    # keep only GENUINELY hex tokens (≥1 a-f letter) — a pure-decimal timestamp / order-id / user-id must
    # never be read as a commit SHA (would falsely 'commit-confirm' an unrelated error). Real 40-char SHAs
    # almost always contain a letter; a rare all-decimal task SHA simply won't commit-match (falls back to
    # the other signals) — the safe failure direction.
    hay_shas = {h for h in _HEX_RX.findall(haystack) if any(ch in "abcdef" for ch in h)}
    task_shas = [(g.get("merge_sha") or "").strip().lower(), (g.get("commit_sha") or "").strip().lower()]
    task_shas += [(c.get("sha") or "").strip().lower() for c in (g.get("commits") or [])]
    if hay_shas and any(len(cs) >= 7 and any(cs == hs or cs.startswith(hs) or hs.startswith(cs) for hs in hay_shas)
                        for cs in task_shas if cs):
        score += W_COMMIT; matched.append("commit")

    ver = (t.get("version") or "").strip()
    if ver:
        vlow = ver.lower()
        # release==version AND this issue's project is in that release's projects → the deploy this shipped
        if matched_rel and vlow == (matched_rel.get("version") or "").lower():
            proj_l = project.strip().lower()
            if not matched_rel.get("projects") or proj_l in matched_rel["projects"] or any(
                    p in proj_l or proj_l in p for p in matched_rel["projects"] if p):
                score += W_RELEASE; matched.append("release")
        # the issue text names the deploy version — WORD-BOUNDED + length-floored so a short/generic
        # version ('1.0') can't spuriously match; a real tag like 'v2.2.1V' still matches on its boundary.
        if len(vlow) >= 4 and _bounded(vlow, haystack):
            score += W_VERSION_TEXT; matched.append("version_text")

    # service / subsystem token overlap
    task_hints = _service_tokens(" ".join(str(t.get(k) or "") for k in ("title", "label", "version"))) \
        | _service_tokens(g.get("repo") or "") | _service_tokens(g.get("branch") or "")
    issue_service = _service_tokens(project) | _service_tokens(culprit.replace(".", " "))
    if task_hints & issue_service:
        score += W_SERVICE; matched.append("service")

    # deploy window (firstSeen after the anchor — minus a small skew grace — and within the soak length)
    in_window = False
    if anchor_dt and first_seen:
        win_start = anchor_dt - timedelta(minutes=WINDOW_GRACE_MIN)
        win_end = anchor_dt + timedelta(hours=WATCH_HOURS)
        in_window = win_start <= first_seen <= win_end or (last_seen and win_start <= last_seen <= win_end)
        if in_window:
            score += W_WINDOW; matched.append("window")

    # Sentry's OWN regression flag — a previously-resolved error that came back (strong "the deploy broke it")
    if regressed:
        score += W_REGRESSION; matched.append("regressed")

    if unhandled:
        score += W_UNHANDLED; matched.append("unhandled")
    if count >= MIN_COUNT:
        score += W_VOLUME; matched.append("volume")
        if user_count >= USERS_SEVERE:                 # a second, independent severity dim (research §escalating)
            score += W_VOLUME; matched.append("many_users")

    # pre-existing veto — the error existed BEFORE the deploy → not introduced by it. Skip when an
    # explicit reference already attributes it (the text names the deploy, timestamps notwithstanding).
    explicit = bool(_EXPLICIT_KEYS & set(matched))
    veto, veto_reason = False, ""
    # use the SAME grace-adjusted boundary as the window check, so an issue scored 'in window' at the
    # grace edge isn't contradictorily vetoed by a stricter boundary on the very next line.
    if anchor_dt and first_seen and first_seen < (anchor_dt - timedelta(minutes=WINDOW_GRACE_MIN)) and not explicit:
        veto, veto_reason = True, "pre-existing (first seen before the deploy)"

    if veto:
        return {"score": 0.0, "tier": "ignore", "matched_keys": matched, "veto": True,
                "veto_reason": veto_reason, "tie": "none", "title": title, "culprit": culprit,
                "count": count, "user_count": user_count, "status": status, "substatus": substatus,
                "level": level, "unhandled": unhandled, "first_seen": _iso(first_seen),
                "project": project, "permalink": permalink}

    score = round(min(score, 1.0), 4)
    # LINKAGE requirement: a match must tie to THIS task somehow (ref/commit/release/version/service/window).
    # Severity alone (unhandled+volume) is not attribution — an unrelated crash must never surface on a task.
    has_linkage = bool({"task_ref", "commit", "release", "version_text", "service", "window"} & set(matched))
    # a STRONG verdict additionally requires a strong ANCHOR (never file on service/time alone)
    has_anchor = bool({"task_ref", "commit", "release", "version_text"} & set(matched))
    if not has_linkage:
        tier = "ignore"
    elif score >= STRONG and has_anchor:
        tier = "strong"
    elif score >= MEDIUM:
        tier = "medium"
    elif score >= WEAK:
        tier = "weak"
    else:
        tier = "ignore"

    # bare-release stub (Sentry auto-created, commitCount 0) → no code-diff evidence is possible → cap at
    # medium: pure timing/text correlation should be reviewed, not auto-filed (research: sentry-attribution).
    capped_reason = ""
    if tier == "strong" and matched_rel is not None and "release" in matched and \
            int(matched_rel.get("commit_count") or 0) == 0 and "commit" not in matched and "task_ref" not in matched:
        tier, capped_reason = "medium", "release has no linked commits (timing-only)"

    tie = ("commit" if "commit" in matched else "release" if "release" in matched
           else "reference" if "task_ref" in matched or "version_text" in matched
           else "time" if "window" in matched else "none")

    return {"score": score, "tier": tier, "matched_keys": matched, "veto": False, "veto_reason": "",
            "capped_reason": capped_reason, "tie": tie, "regressed": regressed, "escalating": escalating,
            "title": title, "culprit": culprit, "count": count, "user_count": user_count,
            "status": status, "substatus": substatus, "level": level, "unhandled": unhandled,
            "first_seen": _iso(first_seen), "project": project, "permalink": permalink}


def _iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S") if isinstance(dt, datetime) else ""


# ── the whole pass for one task ──────────────────────────────────────────────────────────────────
def evaluate_task(kg_db, t, filed_fingerprints=None):
    """Read-only attribution pass. Returns:
      {sentry_connected, scanned, distinct, anchor_at, anchor_source, file, review, possible}
    `file` = FRESH strong (auto-bug, capped, already-filed EXCLUDED before the cap so a new regression
    is never crowded out), `review` = medium + overflow + already-filed-strong (surfaced/one-click),
    `possible` = weak. `filed_fingerprints` = the task's already-filed ledger. NOTE kg_db=None is the
    intentional global/single-user fallback (→ default atmos_kg, where the unscoped user's data lives —
    same contract as server._active_kg_db_name()); a scoped request always carries its workspace kg_db."""
    connected = has_sentry(kg_db)
    empty = {"sentry_connected": connected, "scanned": 0, "distinct": 0, "anchor_at": "",
             "anchor_source": "", "file": [], "review": [], "possible": []}
    if not connected:
        return empty
    filed = set(filed_fingerprints if filed_fingerprints is not None
                else (((t.get("gate") or {}).get("sentry") or {}).get("filed_fingerprints") or []))

    releases = load_releases(kg_db)
    anchor = deploy_anchor(t, releases)
    rows = candidate_rows(kg_db, t)

    # 1) DEDUP raw rows by the Sentry issue's OWN id — a re-synced issue appears as several snapshots at
    #    different times; keep only the highest-count snapshot per distinct issue id so re-syncs can't
    #    inflate the reported event/occurrence counts.
    by_id = {}
    for row in rows:
        flat = row["flat"]
        iid = str(_leaf(flat, "shortId") or _leaf(flat, "id") or row.get("signal_id") or "")
        cnt = _ci(_leaf(flat, "count", "timesSeen"))
        prev = by_id.get(iid)
        if not prev or cnt >= prev[0]:
            by_id[iid] = (cnt, row)

    # 2) score each DISTINCT issue, then GROUP by logical fingerprint (title|culprit) for the human view —
    #    occurrences = distinct issue ids sharing the fingerprint; total_count = sum of per-issue counts.
    groups = {}
    for iid, (_c, row) in by_id.items():
        rec = score_issue(t, row["flat"], releases, anchor)
        if rec["tier"] == "ignore":
            continue
        rec["signal_id"] = row.get("signal_id")
        rec["short_id"] = str(_leaf(row["flat"], "shortId") or "")
        fp = ((rec["title"].strip().lower() + "|" + rec["culprit"].strip().lower()).strip("|")
              or rec["short_id"] or rec["signal_id"] or iid)
        rec["fingerprint"] = fp
        g = groups.get(fp)
        if not g:
            groups[fp] = {**rec, "occurrences": 1, "total_count": rec["count"],
                          "signal_ids": [rec["signal_id"]], "short_ids": [rec["short_id"]]}
        else:
            g["occurrences"] += 1
            g["total_count"] += rec["count"]
            if len(g["signal_ids"]) < 50:
                g["signal_ids"].append(rec["signal_id"]); g["short_ids"].append(rec["short_id"])
            if (rec["score"], rec["count"]) > (g["score"], g["count"]):
                groups[fp] = {**rec, "occurrences": g["occurrences"], "total_count": g["total_count"],
                              "signal_ids": g["signal_ids"], "short_ids": g["short_ids"]}

    reps = sorted(groups.values(), key=lambda r: (-r["score"], -r["total_count"], str(r.get("fingerprint"))))
    strong = [r for r in reps if r["tier"] == "strong"]
    review = [r for r in reps if r["tier"] == "medium"]
    possible = [r for r in reps if r["tier"] == "weak"]

    # 3) exclude ALREADY-FILED strong issues from the auto-file cap (they're tracked, surfaced-not-refiled)
    #    BEFORE capping — so a genuinely NEW strong regression is never crowded out of `file`.
    fresh_strong = [r for r in strong if r["fingerprint"] not in filed]
    already_strong = [dict(r, already_filed=True) for r in strong if r["fingerprint"] in filed]
    file_, overflow = fresh_strong[:MAX_FILE], fresh_strong[MAX_FILE:]
    review = overflow + already_strong + review
    return {"sentry_connected": True, "scanned": len(rows), "distinct": len(reps),
            "anchor_at": _iso(anchor[0]), "anchor_source": anchor[1],
            "file": file_, "review": review, "possible": possible}
