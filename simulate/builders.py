"""Per-stream payload builders — one per (integration, stream), matched byte-for-shape to the
real payloads sampled from atmos.integration_raw. Each builder(ctx) returns a payload dict;
gen.py wraps it with ingest.engine.build_envelope so rows are identical to a real sync.

Structured/event streams are pure deterministic templating (0 LLM tokens). Human-text streams
pull from the Prose provider (deterministic, optionally LLM-overridden for the narrative pool).
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from . import world as w
from .text import PROSE

# ── per-stream (primary_key, cursor_field) — drives external_id + cursor_value ────
STREAM_META = {
    ("amplitude", "events"): ("uuid", "event_time"),
    ("amplitude", "users"): ("id", "date"),
    ("amplitude", "event_segmentation"): ("id", "date"),
    ("confluence", "pages"): ("id", "createdAt"), ("confluence", "blog_posts"): ("id", "createdAt"),
    ("confluence", "comments"): ("id", "createdAt"), ("confluence", "spaces"): ("id", None),
    ("confluence", "users"): ("accountId", None),
    ("datadog", "events"): ("id", "date_happened"), ("datadog", "logs"): ("id", None),
    ("datadog", "incidents"): ("id", "modified"), ("datadog", "monitors"): ("id", "modified"),
    ("datadog", "slos"): ("id", None),
    ("figma", "comments"): ("id", "created_at"), ("figma", "files"): ("key", "last_modified"),
    ("figma", "file_versions"): ("id", "created_at"), ("figma", "components"): ("key", None),
    ("figma", "projects"): ("id", None),
    ("gdrive", "files"): ("id", "modifiedTime"), ("gdrive", "comments"): ("id", "modifiedTime"),
    ("gdrive", "revisions"): ("id", "modifiedTime"), ("gdrive", "permissions"): ("id", None),
    ("gdrive", "changes"): ("id", "time"),
    ("github", "issues"): ("id", "updated_at"), ("github", "pull_requests"): ("id", "updated_at"),
    ("github", "commits"): ("sha", "committed_date"), ("github", "comments"): ("id", "updated_at"),
    ("github", "events"): ("id", "created_at"),
    ("gitlab", "issues"): ("id", "updated_at"), ("gitlab", "merge_requests"): ("id", "updated_at"),
    ("gitlab", "commits"): ("id", "committed_date"), ("gitlab", "pipelines"): ("id", "updated_at"),
    ("gitlab", "jobs"): ("id", "created_at"),
    ("jira", "issues"): ("id", "fields.updated"),
    ("linear", "issues"): ("id", "updatedAt"), ("linear", "comments"): ("id", "updatedAt"),
    ("linear", "cycles"): ("id", "updatedAt"), ("linear", "projects"): ("id", "updatedAt"),
    ("linear", "users"): ("id", None),
    ("intercom", "conversations"): ("id", "updated_at"), ("intercom", "contacts"): ("id", "updated_at"),
    ("intercom", "tickets"): ("id", "updated_at"), ("intercom", "companies"): ("id", "updated_at"),
    ("mixpanel", "events"): ("insert_id", "properties.time"), ("mixpanel", "profiles"): ("distinct_id", None),
    ("notion", "pages"): ("id", "last_edited_time"), ("notion", "blocks"): ("id", "last_edited_time"),
    ("notion", "comments"): ("id", "created_time"), ("notion", "databases"): ("id", None),
    ("notion", "users"): ("id", None),
    ("posthog", "events"): ("id", "timestamp"), ("posthog", "persons"): ("id", "created_at"),
    ("posthog", "insights"): ("id", "updated_at"), ("posthog", "feature_flags"): ("id", "updated_at"),
    ("sentry", "events"): ("id", "dateCreated"), ("sentry", "issues"): ("id", "lastSeen"),
    ("sentry", "releases"): ("version", "dateCreated"), ("sentry", "projects"): ("id", None),
    ("sentry", "teams"): ("id", None),
    ("slack", "messages"): ("ts", "ts"), ("slack", "channels"): ("id", None), ("slack", "users"): ("id", None),
    ("stripe", "charges"): ("id", "created"), ("stripe", "invoices"): ("id", "created"),
    ("stripe", "subscriptions"): ("id", "created"), ("stripe", "customers"): ("id", "created"),
    ("stripe", "events"): ("id", "created"),
    ("teams", "channel_messages"): ("id", "lastModifiedDateTime"),
    ("teams", "chat_messages"): ("id", "lastModifiedDateTime"),
    ("teams", "channels"): ("id", None), ("teams", "users"): ("id", None),
    ("zendesk", "tickets"): ("id", "generated_timestamp"), ("zendesk", "ticket_metrics"): ("id", "updated_at"),
    ("zendesk", "users"): ("id", "updated_at"), ("zendesk", "organizations"): ("id", "updated_at"),
}


@dataclass
class Ctx:
    rng: random.Random
    integ: str
    stream: str
    pool: str            # narrative | bau | noise
    init: dict | None
    dt: datetime
    seq: int
    extra: dict = field(default_factory=dict)


# ── id helpers ───────────────────────────────────────────────────────────────────
def _hx(rng: random.Random, n: int = 24) -> str:
    return "".join(rng.choice("0123456789abcdef") for _ in range(n))


def _uuid(rng: random.Random) -> str:
    h = _hx(rng, 32)
    return f"{h[:8]}-{h[8:12]}-4{h[13:16]}-{rng.choice('89ab')}{h[17:20]}-{h[20:32]}"


def _iso(dt): return w.iso(dt)
def _ep(dt): return w.epoch(dt)


def _created_before(ctx: Ctx, max_days=30):
    return ctx.dt - timedelta(days=ctx.rng.uniform(0, max_days), hours=ctx.rng.uniform(0, 12))


# ── AMPLITUDE ──────────────────────────────────────────────────────────────────────
def amplitude_events(ctx: Ctx):
    m = w.member(ctx.rng)
    name, meta = w.event_choice(ctx.rng)
    v = (ctx.init or {}).get("versions") or [w.version_at(ctx.dt)]
    ver = ctx.rng.choice(v) if ctx.pool != "noise" else w.version_at(ctx.dt)
    props = {"app_version": ver, "platform": m["platform"], "feature": meta["cat"]}
    if meta["kind"] == "failure":
        props["error"] = ctx.rng.choice((ctx.init or {}).get("errors") or w.ERROR_TYPES)
        props["success"] = False
    elif meta["kind"] == "success":
        props["success"] = True
    if meta["cat"] == "recovery":
        props["recovery_score"] = ctx.rng.randint(1, 100)
    if meta["cat"] == "workout":
        props["avg_hr"] = ctx.rng.randint(90, 175); props["strain"] = round(ctx.rng.uniform(4, 20), 1)
    if meta["cat"] == "sleep":
        props["sleep_performance"] = ctx.rng.randint(40, 100)
    return {
        "uuid": _uuid(ctx.rng), "event_id": 1000000 + ctx.seq, "event_type": name,
        "event_time": _iso(ctx.dt), "user_id": m["user_id"], "device_id": m["device_id"],
        "session_id": _ep(ctx.dt) * 1000, "$insert_id": _hx(ctx.rng, 32),
        "event_properties": props, "user_properties": {"plan": m["tier"].lower(), "device": m["device"]},
        "platform": m["platform"], "country": m["country"], "city": m["city"],
    }


def amplitude_users(ctx: Ctx):
    return {"date": ctx.dt.strftime("%Y-%m-%d"), "id": f"amp_user_{ctx.seq}",
            "series": [ctx.rng.randint(8000, 42000)]}


def amplitude_event_segmentation(ctx: Ctx):
    return {"date": ctx.dt.strftime("%Y-%m-%d"), "id": f"amp_seg_{ctx.seq}",
            "series": [ctx.rng.randint(500, 9000)]}


# ── MIXPANEL ────────────────────────────────────────────────────────────────────────
def mixpanel_events(ctx: Ctx):
    m = w.member(ctx.rng)
    name, meta = w.event_choice(ctx.rng)
    ver = ctx.rng.choice((ctx.init or {}).get("versions") or [w.version_at(ctx.dt)])
    props = {"time": _ep(ctx.dt), "$insert_id": _hx(ctx.rng, 32), "distinct_id": m["distinct_id"],
             "$city": m["city"], "$os": "iOS" if m["platform"] == "iOS" else "Android",
             "app_version": ver, "tier": m["tier"], "device": m["device"]}
    if meta["kind"] == "failure":
        props["error"] = ctx.rng.choice((ctx.init or {}).get("errors") or w.ERROR_TYPES)
    return {"event": name, "properties": props, "insert_id": _hx(ctx.rng, 32)}


def mixpanel_profiles(ctx: Ctx):
    m = w.member(ctx.rng)
    return {"distinct_id": m["distinct_id"], "$properties": {
        "$name": m["name"], "$email": m["email"], "$city": m["city"], "tier": m["tier"],
        "device": m["device"], "$last_seen": _iso(ctx.dt)}}


# ── POSTHOG ──────────────────────────────────────────────────────────────────────────
def posthog_events(ctx: Ctx):
    m = w.member(ctx.rng)
    name, meta = w.event_choice(ctx.rng)
    ver = ctx.rng.choice((ctx.init or {}).get("versions") or [w.version_at(ctx.dt)])
    props = {"$current_url": "/" + meta["cat"], "app_version": ver,
             "$browser": "Mobile Safari" if m["platform"] == "iOS" else "Chrome", "tier": m["tier"]}
    if meta["kind"] == "failure":
        props["error"] = ctx.rng.choice((ctx.init or {}).get("errors") or w.ERROR_TYPES)
    return {"id": _uuid(ctx.rng), "event": w.snake(name), "timestamp": _iso(ctx.dt),
            "distinct_id": m["distinct_id"], "properties": props, "person": {"id": _uuid(ctx.rng)}}


def posthog_persons(ctx: Ctx):
    m = w.member(ctx.rng)
    return {"id": _uuid(ctx.rng), "uuid": _uuid(ctx.rng), "name": m["name"],
            "distinct_ids": [m["distinct_id"]], "properties": {"email": m["email"], "tier": m["tier"]},
            "created_at": _iso(m["joined"]), "is_identified": True}


def posthog_insights(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Growth")
    return {"id": 1000 + ctx.seq, "short_id": _hx(ctx.rng, 8),
            "name": PROSE._fill("{area} funnel — weekly", ctx).title(),
            "filters": {"insight": "FUNNELS"}, "created_at": _iso(_created_before(ctx)),
            "updated_at": _iso(ctx.dt), "created_by": {"first_name": e["first"], "email": e["email"]}}


def posthog_feature_flags(ctx: Ctx):
    flag = ctx.rng.choice(w.FEATURE_FLAGS)
    e = w.emp_for_team(ctx.rng, "iOS")
    return {"id": 2000 + ctx.seq, "key": flag, "name": flag.replace("_", " ").title(),
            "active": ctx.rng.random() < 0.7, "filters": {"groups": [{"rollout_percentage": ctx.rng.choice([5, 10, 25, 50, 100])}]},
            "created_at": _iso(_created_before(ctx)), "updated_at": _iso(ctx.dt),
            "created_by": {"first_name": e["first"], "email": e["email"]}}


# ── STRIPE ───────────────────────────────────────────────────────────────────────────
_STRIPE_DESC = [("WHOOP Peak membership (annual)", 23900), ("WHOOP One membership (annual)", 19900),
                ("WHOOP Life membership (annual)", 35900), ("SuperKnit band", 4900),
                ("CloudKnit band", 3900), ("Bicep band", 3900), ("Wireless PowerPack", 4900),
                ("Advanced Labs — 65-biomarker panel", 24900), ("5.0 upgrade fee", 4900),
                ("MG upgrade fee", 7900), ("SportFlex band", 5900)]


def _stripe_amount(ctx):
    if ctx.init and ctx.init["id"] == "advanced_labs":
        return "Advanced Labs — 65-biomarker panel", 24900
    if ctx.init and ctx.init["id"] == "upgrade_policy":
        return ctx.rng.choice([("5.0 upgrade fee", 4900), ("MG upgrade fee", 7900)])
    return ctx.rng.choice(_STRIPE_DESC)


_PROMOS = ["", "", "", "WELCOME20", "PODCAST15", "FRIEND25", "NEWYEAR", "STUDENT", "MILITARY", "BF2025"]


def stripe_charges(ctx: Ctx):
    m = w.member(ctx.rng)
    desc, base = _stripe_amount(ctx)
    # realistic amount variation (tax/proration/discount) so no two charges are byte-identical → the
    # KG keeps them as distinct signals instead of dedup-collapsing same-price charges.
    amt = max(100, base + ctx.rng.randint(-600, 900))
    failed = ctx.rng.random() < 0.09
    promo = ctx.rng.choice(_PROMOS)
    order = f"WH{ctx.rng.randint(100000, 999999)}"
    desc2 = f"{desc} — order {order}"
    return {"id": "ch_" + _hx(ctx.rng, 22), "object": "charge", "amount": amt,
            "amount_captured": 0 if failed else amt, "amount_refunded": 0, "currency": "usd",
            "status": "failed" if failed else "succeeded", "paid": not failed, "refunded": False,
            "captured": not failed, "customer": m["stripe_customer"], "payment_intent": "pi_" + _hx(ctx.rng, 22),
            "description": desc2, "created": _ep(ctx.dt),
            "failure_code": "card_declined" if failed else None,
            "failure_message": "Your card was declined." if failed else None,
            "metadata": {"tier": m["tier"], "app_version": w.version_at(ctx.dt), "item": desc,
                         "order_id": order, "promo_code": promo, "customer_name": m["name"]}}


def stripe_refunds_as_charge(ctx: Ctx):  # upgrade-policy refunds ride the charges stream
    return stripe_charges(ctx)


def stripe_invoices(ctx: Ctx):
    m = w.member(ctx.rng)
    _, amt = ctx.rng.choice([("Peak", 23900), ("One", 19900), ("Life", 35900)])
    return {"id": "in_" + _hx(ctx.rng, 22), "object": "invoice", "customer": m["stripe_customer"],
            "status": ctx.rng.choice(["paid", "paid", "paid", "open"]), "amount_due": amt,
            "amount_paid": amt, "currency": "usd", "total": amt, "created": _ep(ctx.dt),
            "number": f"WHOOP-{ctx.rng.randint(10000, 99999)}", "metadata": {"tier": m["tier"]}}


def stripe_subscriptions(ctx: Ctx):
    m = w.member(ctx.rng)
    start = _created_before(ctx, 365)
    status = ctx.rng.choice(["active", "active", "active", "trialing", "canceled", "past_due"])
    return {"id": "sub_" + _hx(ctx.rng, 14), "object": "subscription", "customer": m["stripe_customer"],
            "status": status, "current_period_start": _ep(start),
            "current_period_end": _ep(start + timedelta(days=365)), "created": _ep(start),
            "cancel_at_period_end": status == "canceled", "metadata": {"tier": m["tier"]}}


def stripe_customers(ctx: Ctx):
    m = w.member(ctx.rng)
    return {"id": m["stripe_customer"], "object": "customer", "email": m["email"], "name": m["name"],
            "balance": 0, "currency": "usd", "created": _ep(m["joined"]), "delinquent": False,
            "metadata": {"tier": m["tier"], "device": m["device"]}}


def stripe_events(ctx: Ctx):
    m = w.member(ctx.rng)
    desc, amt = _stripe_amount(ctx)
    typ = ctx.rng.choice(["charge.succeeded", "charge.failed", "invoice.paid",
                          "customer.subscription.created", "customer.subscription.deleted"])
    return {"id": "evt_" + _hx(ctx.rng, 22), "object": "event", "type": typ, "created": _ep(ctx.dt),
            "livemode": True, "api_version": "2024-06-20",
            "data": {"object": {"id": "pi_" + _hx(ctx.rng, 18), "amount": amt, "description": desc,
                                "customer": m["stripe_customer"],
                                "metadata": {"tier": m["tier"], "app_version": w.version_at(ctx.dt), "item": desc}}},
            "pending_webhooks": 0}


# ── SENTRY ───────────────────────────────────────────────────────────────────────────
def _sentry_project(ctx):
    if ctx.init and ctx.init.get("sentry_projects"):
        slug = ctx.rng.choice(ctx.init["sentry_projects"])
    else:
        slug = ctx.rng.choice([p[0] for p in w.SENTRY_PROJECTS])
    for s, n, plat in w.SENTRY_PROJECTS:
        if s == slug:
            return s, n, plat
    return slug, slug.replace("-", " ").title(), "python"


def sentry_issues(ctx: Ctx):
    slug, pname, plat = _sentry_project(ctx)
    s = PROSE.sentry_title(ctx)
    first = _created_before(ctx, 20)
    hot = ctx.pool == "narrative"
    return {"id": str(200000 + ctx.seq), "shortId": f"{slug.upper()[:8]}-{ctx.seq % 999}",
            "title": s["title"], "culprit": s["culprit"], "level": ctx.rng.choice(["error", "error", "warning", "fatal"]),
            "status": ctx.rng.choice(["unresolved", "unresolved", "resolved", "ignored"]),
            "metadata": {"type": s["error_type"], "value": s["title"][:90]},
            "count": str(ctx.rng.randint(200, 4000) if hot else ctx.rng.randint(1, 120)),
            "userCount": ctx.rng.randint(150, 900) if hot else ctx.rng.randint(1, 60),
            "firstSeen": _iso(first), "lastSeen": _iso(ctx.dt),
            "project": {"slug": slug, "name": pname}, "platform": plat,
            "isUnhandled": ctx.rng.random() < 0.5}


def sentry_events(ctx: Ctx):
    slug, pname, plat = _sentry_project(ctx)
    s = PROSE.sentry_title(ctx)
    m = w.member(ctx.rng)
    ver = ctx.rng.choice((ctx.init or {}).get("versions") or [w.version_at(ctx.dt)])
    return {"id": _hx(ctx.rng, 32), "eventID": _hx(ctx.rng, 32), "groupID": str(200000 + ctx.rng.randint(0, 400)),
            "title": s["error_type"], "message": s["title"], "platform": plat, "type": "error",
            "dateCreated": _iso(ctx.dt),
            "tags": [{"key": "release", "value": ver}, {"key": "environment", "value": "production"},
                     {"key": "device", "value": m["device"]}],
            "user": {"id": str(m["num"]), "email": m["email"]}}


def sentry_releases(ctx: Ctx):
    ver = w.version_at(ctx.dt)
    slug, _, _ = _sentry_project(ctx)
    return {"version": ver + f".{ctx.seq}", "shortVersion": ver, "dateCreated": _iso(ctx.dt),
            "dateReleased": _iso(ctx.dt), "commitCount": ctx.rng.randint(5, 60),
            "deployCount": ctx.rng.randint(1, 4), "projects": [{"slug": slug}]}


def sentry_projects(ctx: Ctx):
    slug, pname, plat = w.SENTRY_PROJECTS[ctx.seq % len(w.SENTRY_PROJECTS)]
    return {"id": str(300000 + ctx.seq), "slug": slug, "name": pname, "platform": plat,
            "dateCreated": _iso(_created_before(ctx, 300)), "status": "active"}


def sentry_teams(ctx: Ctx):
    teams = list(w.JIRA_PROJECTS.keys())
    t = teams[ctx.seq % len(teams)]
    return {"id": str(400000 + ctx.seq), "slug": t.lower(), "name": t,
            "dateCreated": _iso(_created_before(ctx, 300)), "memberCount": ctx.rng.randint(3, 12)}


# ── GITHUB ───────────────────────────────────────────────────────────────────────────
def _repo(ctx):
    if ctx.init and ctx.init.get("repos"):
        return ctx.rng.choice(ctx.init["repos"])
    return ctx.rng.choice(w.REPOS)


def github_issues(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    wi = PROSE.work_item(ctx)
    created = _created_before(ctx, 40)
    state = ctx.rng.choice(["open", "closed", "closed"])
    labels = [{"name": l} for l in ctx.rng.sample(["bug", "enhancement", "sync", "firmware", "ios",
              "android", "ml", "p1", "p2", "regression", "good-first-issue"], k=ctx.rng.randint(1, 3))]
    return {"id": 5000000 + ctx.seq, "number": 100 + ctx.seq, "node_id": "I_" + _hx(ctx.rng, 8),
            "title": wi["title"], "body": wi["body"], "state": state,
            "user": {"login": e["gh_login"], "id": e["gh_id"]}, "labels": labels,
            "comments": ctx.rng.randint(0, 8), "created_at": _iso(created), "updated_at": _iso(ctx.dt),
            "closed_at": _iso(ctx.dt) if state == "closed" else None,
            "html_url": f"https://github.com/whoop/{_repo(ctx)}/issues/{100 + ctx.seq}",
            "author_association": "MEMBER"}


def github_pull_requests(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    pr = PROSE.pull_request(ctx)
    created = _created_before(ctx, 14)
    merged = ctx.rng.random() < 0.72
    repo = _repo(ctx)
    return {"id": 6000000 + ctx.seq, "number": 800 + ctx.seq, "node_id": "PR_" + _hx(ctx.rng, 8),
            "title": pr["title"], "body": pr["body"], "state": "closed" if merged else ctx.rng.choice(["open", "closed"]),
            "draft": ctx.rng.random() < 0.1, "merged": merged, "merged_at": _iso(ctx.dt) if merged else None,
            "user": {"login": e["gh_login"], "id": e["gh_id"]},
            "head": {"ref": f"feat/{w.snake(PROSE._kw(ctx))[:18]}-{ctx.seq}", "sha": _hx(ctx.rng, 32)},
            "base": {"ref": "main", "sha": _hx(ctx.rng, 32)},
            "labels": [{"name": l} for l in ctx.rng.sample(["bug", "feature", "infra", "ml"], k=1)],
            "created_at": _iso(created), "updated_at": _iso(ctx.dt), "commits": ctx.rng.randint(1, 12),
            "additions": ctx.rng.randint(5, 600), "deletions": ctx.rng.randint(0, 300),
            "changed_files": ctx.rng.randint(1, 20)}


def github_commits(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    msg = PROSE.commit(ctx)
    d = _iso(ctx.dt)
    return {"sha": _hx(ctx.rng, 32), "node_id": "C_" + _hx(ctx.rng, 8),
            "commit": {"message": msg, "author": {"name": e["name"], "email": e["email"], "date": d},
                       "committer": {"name": e["name"], "email": e["email"], "date": d}, "comment_count": 0},
            "author": {"login": e["gh_login"], "id": e["gh_id"]}, "committed_date": d,
            "html_url": f"https://github.com/whoop/{_repo(ctx)}/commit/{_hx(ctx.rng, 32)}",
            "stats": {"additions": ctx.rng.randint(1, 200), "deletions": ctx.rng.randint(0, 120),
                      "total": ctx.rng.randint(1, 300)}}


def github_comments(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    return {"id": 7000000 + ctx.seq, "node_id": "IC_" + _hx(ctx.rng, 8), "body": PROSE.chat(ctx),
            "user": {"login": e["gh_login"], "id": e["gh_id"]}, "created_at": _iso(_created_before(ctx, 5)),
            "updated_at": _iso(ctx.dt), "issue_url": f"https://github.com/whoop/{_repo(ctx)}/issues/{ctx.rng.randint(1, 400)}",
            "author_association": "MEMBER"}


def github_events(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    typ = ctx.rng.choice(["PushEvent", "PullRequestEvent", "IssuesEvent", "CreateEvent"])
    return {"id": str(8000000 + ctx.seq), "type": typ, "actor": {"login": e["gh_login"], "id": e["gh_id"]},
            "repo": {"name": f"whoop/{_repo(ctx)}"}, "payload": {"action": "opened"}, "public": True,
            "created_at": _iso(ctx.dt)}


# ── GITLAB (secondary repo — firmware/infra) ─────────────────────────────────────────
def gitlab_issues(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Firmware")
    wi = PROSE.work_item(ctx)
    return {"id": 4000 + ctx.seq, "iid": 100 + ctx.seq, "project_id": 77, "title": wi["title"],
            "description": wi["body"], "state": ctx.rng.choice(["opened", "closed"]),
            "labels": ctx.rng.sample(["firmware", "infra", "bug", "hardware", "ci"], k=ctx.rng.randint(1, 2)),
            "author": {"name": e["name"]}, "assignees": [{"name": w.emp_for_team(ctx.rng, "Firmware")["name"]}],
            "created_at": _iso(_created_before(ctx, 30)), "updated_at": _iso(ctx.dt),
            "web_url": f"https://gitlab.com/whoop/firmware/-/issues/{100 + ctx.seq}",
            "upvotes": ctx.rng.randint(0, 12)}


def gitlab_merge_requests(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Firmware")
    pr = PROSE.pull_request(ctx)
    merged = ctx.rng.random() < 0.7
    return {"id": 5000 + ctx.seq, "iid": 100 + ctx.seq, "project_id": 77, "title": pr["title"],
            "description": pr["body"], "state": "merged" if merged else ctx.rng.choice(["opened", "closed"]),
            "merged_at": _iso(ctx.dt) if merged else None, "target_branch": "main",
            "source_branch": f"fw/{ctx.seq}", "author": {"name": e["name"]},
            "labels": ctx.rng.sample(["firmware", "ota", "sensor"], k=1),
            "created_at": _iso(_created_before(ctx, 12)), "updated_at": _iso(ctx.dt),
            "web_url": f"https://gitlab.com/whoop/firmware/-/merge_requests/{100 + ctx.seq}"}


def gitlab_commits(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Firmware")
    d = _iso(ctx.dt)
    return {"id": _hx(ctx.rng, 32), "short_id": _hx(ctx.rng, 8), "title": PROSE.commit(ctx),
            "message": PROSE.commit(ctx), "author_name": e["name"], "author_email": e["email"],
            "authored_date": d, "committer_name": e["name"], "committed_date": d,
            "web_url": f"https://gitlab.com/whoop/firmware/-/commit/{_hx(ctx.rng, 12)}"}


def gitlab_pipelines(ctx: Ctx):
    return {"id": 9000 + ctx.seq, "iid": 100 + ctx.seq, "project_id": 77,
            "status": ctx.rng.choice(["success", "success", "failed", "running"]),
            "source": "push", "ref": "main", "sha": _hx(ctx.rng, 32),
            "web_url": f"https://gitlab.com/whoop/firmware/-/pipelines/{9000 + ctx.seq}",
            "created_at": _iso(_created_before(ctx, 1)), "updated_at": _iso(ctx.dt),
            "duration": ctx.rng.randint(60, 1800), "user": {"name": w.emp_for_team(ctx.rng, "Firmware")["name"]}}


def gitlab_jobs(ctx: Ctx):
    return {"id": 11000 + ctx.seq, "name": ctx.rng.choice(["build", "test", "lint", "flash", "deploy"]),
            "stage": ctx.rng.choice(["build", "test", "deploy"]),
            "status": ctx.rng.choice(["success", "success", "failed"]), "ref": "main",
            "created_at": _iso(ctx.dt), "duration": ctx.rng.randint(10, 600),
            "user": {"name": w.emp_for_team(ctx.rng, "Firmware")["name"]}}


# ── JIRA (primary tracker) ───────────────────────────────────────────────────────────
_JIRA_STATUS = [("To Do", "new", "blue-gray"), ("In Progress", "indeterminate", "yellow"),
                ("In Review", "indeterminate", "yellow"), ("Done", "done", "green")]
_JIRA_PRIO = ["Highest", "High", "Medium", "Medium", "Low"]
_JIRA_TYPE = [("Bug", "10004"), ("Story", "10001"), ("Task", "10007"), ("Epic", "10000"), ("Sub-task", "10003")]


def _adf(text):
    return {"type": "doc", "version": 1, "content": [{"type": "paragraph",
            "content": [{"type": "text", "text": text}]}]}


def _jira_user(e):
    return {"accountId": e["jira_account"], "displayName": e["name"], "emailAddress": e["email"],
            "active": True, "accountType": "atlassian"}


def jira_issues(ctx: Ctx):
    team = (ctx.init or {}).get("jira_team") or ctx.rng.choice(list(w.JIRA_PROJECTS.keys()))
    pkey, pname = w.JIRA_PROJECTS.get(team, ("PROD", "Product"))
    e = w.emp_for_team(ctx.rng, team)
    reporter = w.emp_for_team(ctx.rng, team)
    wi = PROSE.work_item(ctx)
    st_name, st_key, st_col = ctx.rng.choice(_JIRA_STATUS)
    it_name, it_id = ctx.rng.choice(_JIRA_TYPE) if ctx.pool != "noise" else ("Task", "10007")
    created = _created_before(ctx, 45)
    num = 100 + ctx.seq
    labels = ctx.rng.sample(["ios", "android", "backend", "ml", "firmware", "p1", "p2", "regression",
                             "customer-reported", "tech-debt"], k=ctx.rng.randint(0, 3))
    return {"expand": "renderedFields,names,schema", "id": str(10000 + ctx.seq),
            "self": f"https://whoop.atlassian.net/rest/api/3/issue/{10000 + ctx.seq}",
            "key": f"{pkey}-{num}",
            "fields": {
                "summary": wi["title"], "description": _adf(wi["body"]),
                "issuetype": {"id": it_id, "name": it_name, "subtask": it_name == "Sub-task"},
                "project": {"id": "10002", "key": pkey, "name": pname, "projectTypeKey": "software"},
                "status": {"name": st_name, "statusCategory": {"id": 2, "key": st_key, "name": st_name}},
                "statusCategory": {"id": 2, "key": st_key, "colorName": st_col, "name": st_name},
                "priority": {"name": ctx.rng.choice(_JIRA_PRIO)},
                "assignee": _jira_user(e), "creator": _jira_user(reporter), "reporter": _jira_user(reporter),
                "labels": labels, "components": [], "fixVersions": (
                    [{"name": ctx.rng.choice(ctx.init["versions"])}] if ctx.init and ctx.init.get("versions") else []),
                "created": _iso(created).replace("+00:00", "-0400"),
                "updated": _iso(ctx.dt).replace("+00:00", "-0400"),
                "resolutiondate": (_iso(ctx.dt).replace("+00:00", "-0400") if st_name == "Done" else None),
                "watches": {"watchCount": ctx.rng.randint(0, 6), "isWatching": False}}}


# ── LINEAR (secondary tracker — ML/Data) ─────────────────────────────────────────────
_LINEAR_STATE = [("Backlog", "backlog"), ("Todo", "unstarted"), ("In Progress", "started"),
                 ("In Review", "started"), ("Done", "completed"), ("Canceled", "canceled")]
_LINEAR_PRIO = [(1, "Urgent"), (2, "High"), (3, "Normal"), (4, "Low")]


def linear_issues(ctx: Ctx):
    tkey, tname = ctx.rng.choice(w.LINEAR_TEAMS)
    e = w.emp_for_team(ctx.rng, "DataScience")
    wi = PROSE.work_item(ctx)
    sname, stype = ctx.rng.choice(_LINEAR_STATE)
    prio, plabel = ctx.rng.choice(_LINEAR_PRIO)
    num = 200 + ctx.seq
    return {"id": _uuid(ctx.rng), "identifier": f"{tkey}-{num}", "title": wi["title"],
            "description": wi["body"], "priority": prio, "priorityLabel": plabel,
            "state": {"name": sname, "type": stype}, "assignee": {"name": e["name"]},
            "team": {"key": tkey, "name": tname}, "createdAt": _iso(_created_before(ctx, 30)),
            "updatedAt": _iso(ctx.dt), "url": f"https://linear.app/whoop/issue/{tkey}-{num}", "number": num}


def linear_comments(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "DataScience")
    return {"id": _uuid(ctx.rng), "body": PROSE.chat(ctx), "user": {"name": e["name"]},
            "createdAt": _iso(_created_before(ctx, 3)), "updatedAt": _iso(ctx.dt)}


def linear_cycles(ctx: Ctx):
    start = _created_before(ctx, 14)
    tkey, tname = ctx.rng.choice(w.LINEAR_TEAMS)
    return {"id": _uuid(ctx.rng), "number": ctx.seq, "name": f"Cycle {ctx.seq}",
            "startsAt": _iso(start), "endsAt": _iso(start + timedelta(days=14)),
            "progress": round(ctx.rng.random(), 2), "team": {"key": tkey, "name": tname},
            "createdAt": _iso(start), "updatedAt": _iso(ctx.dt)}


def linear_projects(ctx: Ctx):
    init = ctx.init or w.INITIATIVES[ctx.seq % len(w.INITIATIVES)]
    return {"id": _uuid(ctx.rng), "name": init["title"], "description": PROSE.doc(ctx)["body"][:200],
            "state": ctx.rng.choice(["planned", "started", "completed"]),
            "progress": round(ctx.rng.random(), 2), "createdAt": _iso(_created_before(ctx, 90)),
            "updatedAt": _iso(ctx.dt), "url": f"https://linear.app/whoop/project/{_hx(ctx.rng, 8)}"}


def linear_users(ctx: Ctx):
    e = w.EMPLOYEES[ctx.seq % len(w.EMPLOYEES)]
    return {"id": _uuid(ctx.rng), "name": e["name"], "displayName": e["first"], "email": e["email"],
            "active": True, "createdAt": _iso(_created_before(ctx, 400))}


# ── ZENDESK (support) ─────────────────────────────────────────────────────────────────
def zendesk_tickets(ctx: Ctx):
    s = PROSE.support(ctx)
    m = s["member"]
    created = _created_before(ctx, 6)
    status = ctx.rng.choice(["new", "open", "pending", "solved", "solved", "closed"])
    return {"id": 30000 + ctx.seq, "subject": s["subject"], "description": s["body"], "status": status,
            "priority": ctx.rng.choice(["low", "normal", "normal", "high", "urgent"]),
            "type": ctx.rng.choice(["question", "incident", "problem", "task"]),
            "requester_id": m["zendesk_id"], "assignee_id": 60000 + ctx.rng.randint(0, 20),
            "tags": ctx.rng.sample(["hardware", "sync", "billing", "membership", "hr_accuracy",
                    "band", "app_bug", "labs", "escalated"], k=ctx.rng.randint(1, 3)),
            "created_at": _iso(created), "updated_at": _iso(ctx.dt), "via": {"channel": ctx.rng.choice(["web", "email", "api"])},
            "generated_timestamp": _ep(ctx.dt)}


def zendesk_ticket_metrics(ctx: Ctx):
    return {"id": 40000 + ctx.seq, "ticket_id": 30000 + ctx.rng.randint(0, 300),
            "created_at": _iso(_created_before(ctx, 6)), "updated_at": _iso(ctx.dt),
            "reply_time_in_minutes": {"business": ctx.rng.randint(5, 480)},
            "full_resolution_time_in_minutes": {"business": ctx.rng.randint(30, 5000)},
            "reopens": ctx.rng.randint(0, 2), "replies": ctx.rng.randint(1, 8)}


def zendesk_users(ctx: Ctx):
    m = w.member(ctx.rng)
    return {"id": m["zendesk_id"], "name": m["name"], "email": m["email"], "role": "end-user",
            "active": True, "verified": True, "created_at": _iso(m["joined"]), "updated_at": _iso(ctx.dt)}


_ORG_PREFIX = ["Peak", "Summit", "Apex", "Vital", "Core", "Elite", "Prime", "Momentum", "Endure",
               "Catalyst", "Ascend", "Pulse", "Thrive", "Forge", "Kinetic", "Nova", "Vertex", "Zenith"]
_ORG_KIND = ["Performance", "Wellness Collective", "Athletics", "Health Partners", "Fitness Group",
             "Recovery Lab", "Sports Medicine", "Corporate Wellness", "Training Center", "Human Performance"]


def zendesk_organizations(ctx: Ctx):
    name = f"{ctx.rng.choice(_ORG_PREFIX)} {ctx.rng.choice(_ORG_KIND)}"
    return {"id": 70000 + ctx.seq, "name": name,
            "details": f"{ctx.rng.choice(['B2B wellness','pro team','clinic','gym chain','university'])} account",
            "tags": ctx.rng.sample(["b2b", "enterprise", "wellness", "athletics", "clinical"], k=1),
            "created_at": _iso(_created_before(ctx, 300)), "updated_at": _iso(ctx.dt)}


# ── INTERCOM (in-app support) ─────────────────────────────────────────────────────────
def intercom_conversations(ctx: Ctx):
    s = PROSE.support(ctx)
    m = s["member"]
    return {"id": str(20000 + ctx.seq), "title": s["subject"], "state": ctx.rng.choice(["open", "closed", "snoozed"]),
            "open": ctx.rng.random() < 0.4, "read": True,
            "source": {"type": "conversation", "body": s["body"], "author": {"type": "user", "name": m["name"]}},
            "created_at": _ep(_created_before(ctx, 5)), "updated_at": _ep(ctx.dt),
            "tags": {"tags": [{"name": t} for t in ctx.rng.sample(["hr_accuracy", "sync", "band", "membership",
                     "labs", "billing"], k=ctx.rng.randint(1, 2))]}}


def intercom_contacts(ctx: Ctx):
    m = w.member(ctx.rng)
    return {"id": m["intercom_id"], "role": "user", "email": m["email"], "name": m["name"],
            "created_at": _ep(m["joined"]), "updated_at": _ep(ctx.dt), "last_seen_at": _ep(ctx.dt),
            "custom_attributes": {"tier": m["tier"], "device": m["device"]}}


def intercom_tickets(ctx: Ctx):
    s = PROSE.support(ctx)
    return {"id": str(90000 + ctx.seq), "ticket_id": str(90000 + ctx.seq),
            "ticket_state": ctx.rng.choice(["submitted", "in_progress", "resolved"]),
            "category": ctx.rng.choice(["Hardware", "Billing", "App", "Membership", "Labs"]),
            "created_at": _ep(_created_before(ctx, 5)), "updated_at": _ep(ctx.dt),
            "open": ctx.rng.random() < 0.5,
            "ticket_attributes": {"_default_title_": s["subject"], "_default_description_": s["body"]}}


def intercom_companies(ctx: Ctx):
    return {"id": str(95000 + ctx.seq), "company_id": f"co_{ctx.seq}",
            "name": ctx.rng.choice(["Corporate Wellness Co", "Athletics Dept", "Health Partners",
                    "TeamFit", "Wellbeing Inc"]), "created_at": _ep(_created_before(ctx, 300)),
            "updated_at": _ep(ctx.dt), "user_count": ctx.rng.randint(5, 500),
            "industry": ctx.rng.choice(["Sports", "Healthcare", "Technology", "Fitness"])}


# ── SLACK (primary comms) ─────────────────────────────────────────────────────────────
def _slack_channel(ctx):
    if ctx.pool == "narrative" and ctx.init:
        team = ctx.init.get("team")
        cands = [c for c in w.SLACK_CHANNELS if c[1] == team] or \
                [c for c in w.SLACK_CHANNELS if c[0] in ("incident", "incident-hr", "releases")]
        return ctx.rng.choice(cands)[0] if cands else "incident"
    return ctx.rng.choice(w.SLACK_CHANNELS)[0]


def slack_messages(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    ch = _slack_channel(ctx)
    return {"ts": f"{_ep(ctx.dt)}.{ctx.rng.randint(100000, 999999)}", "type": "message",
            "text": PROSE.chat(ctx), "user": e["slack_id"], "channel": "C_" + ch.upper().replace("-", "_"),
            "thread_ts": None, "reply_count": ctx.rng.randint(0, 12)}


def slack_channels(ctx: Ctx):
    name, team = w.SLACK_CHANNELS[ctx.seq % len(w.SLACK_CHANNELS)]
    return {"id": "C_" + name.upper().replace("-", "_"), "name": name, "is_channel": True,
            "is_private": False, "is_archived": False, "created": _ep(_created_before(ctx, 400)),
            "num_members": ctx.rng.randint(5, 80), "topic": {"value": f"#{name}"}}


def slack_users(ctx: Ctx):
    e = w.EMPLOYEES[ctx.seq % len(w.EMPLOYEES)]
    return {"id": e["slack_id"], "name": e["gh_login"], "real_name": e["name"], "deleted": False,
            "is_bot": False, "profile": {"real_name": e["name"], "email": e["email"], "title": e["role"]},
            "updated": _ep(ctx.dt)}


# ── TEAMS (secondary comms) ───────────────────────────────────────────────────────────
def teams_channel_messages(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    return {"id": str(17744752550 + ctx.seq), "messageType": "message", "createdDateTime": _iso(_created_before(ctx, 1)),
            "lastModifiedDateTime": _iso(ctx.dt), "from": {"user": {"displayName": e["name"]}},
            "body": {"contentType": "html", "content": PROSE.chat(ctx)}, "subject": None}


def teams_chat_messages(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    return {"id": str(17786509870 + ctx.seq), "messageType": "message", "createdDateTime": _iso(_created_before(ctx, 1)),
            "lastModifiedDateTime": _iso(ctx.dt), "from": {"user": {"displayName": e["name"]}},
            "body": {"contentType": "html", "content": PROSE.chat(ctx)}}


def teams_channels(ctx: Ctx):
    name = ctx.rng.choice(["General", "Firmware", "Data Science", "Leadership", "Product", "Design"])
    return {"id": _hx(ctx.rng, 24), "displayName": name, "membershipType": "standard",
            "createdDateTime": _iso(_created_before(ctx, 300))}


def teams_users(ctx: Ctx):
    e = w.EMPLOYEES[ctx.seq % len(w.EMPLOYEES)]
    return {"id": _uuid(ctx.rng), "displayName": e["name"], "mail": e["email"], "jobTitle": e["role"],
            "accountEnabled": True}


# ── NOTION (product docs) ─────────────────────────────────────────────────────────────
def notion_pages(ctx: Ctx):
    doc = PROSE.doc(ctx)
    created = _created_before(ctx, 60)
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    return {"id": _uuid(ctx.rng), "object": "page", "created_time": _iso(created),
            "last_edited_time": _iso(ctx.dt), "parent": {"type": "database_id", "database_id": _uuid(ctx.rng)},
            "archived": False, "properties": {
                "title": {"title": [{"plain_text": doc["title"]}]},
                "Status": {"select": {"name": ctx.rng.choice(["Draft", "In Review", "Done", "Shipped"])}},
                "Owner": {"people": [{"name": e["name"]}]}},
            "url": f"https://notion.so/{_hx(ctx.rng, 32)}"}


def notion_blocks(ctx: Ctx):
    doc = PROSE.doc(ctx)
    body = doc["body"]
    # real Notion rich_text nests the string under text.content — a CONTENT_KEY the normalizer
    # collects (plain_text is NOT a content key, so putting it only there yields empty text).
    return {"id": _uuid(ctx.rng), "object": "block", "type": "paragraph",
            "created_time": _iso(_created_before(ctx, 30)), "last_edited_time": _iso(ctx.dt),
            "has_children": False, "archived": False,
            "paragraph": {"rich_text": [{"type": "text", "text": {"content": body}, "plain_text": body}]}}


def notion_comments(ctx: Ctx):
    return {"id": _uuid(ctx.rng), "object": "comment", "created_time": _iso(ctx.dt),
            "last_edited_time": _iso(ctx.dt), "rich_text": [{"plain_text": PROSE.chat(ctx)}]}


def notion_databases(ctx: Ctx):
    name = ctx.rng.choice(["PRDs", "Eng Roadmap", "Launch Tracker", "Bug Log", "Experiments", "Research"])
    return {"id": _uuid(ctx.rng), "object": "database", "title": [{"plain_text": name}],
            "created_time": _iso(_created_before(ctx, 300)), "last_edited_time": _iso(ctx.dt),
            "properties": {"Name": {"title": {}}, "Status": {"select": {}}}, "url": f"https://notion.so/{_hx(ctx.rng, 32)}",
            "archived": False}


def notion_users(ctx: Ctx):
    e = w.EMPLOYEES[ctx.seq % len(w.EMPLOYEES)]
    return {"id": _uuid(ctx.rng), "object": "user", "type": "person", "name": e["name"],
            "person": {"email": e["email"]}}


# ── CONFLUENCE (eng wiki) ─────────────────────────────────────────────────────────────
def confluence_pages(ctx: Ctx):
    doc = PROSE.doc(ctx)
    team = (ctx.init or {}).get("team", "ENG")
    created = _created_before(ctx, 60)
    return {"id": str(100000 + ctx.seq), "status": "current", "title": doc["title"], "spaceId": team[:6].upper(),
            "authorId": w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))["notion_id"],
            "createdAt": _iso(created),
            "version": {"number": ctx.rng.randint(1, 8), "createdAt": _iso(ctx.dt), "message": "edit"},
            "body": {"storage": {"value": doc["body"], "representation": "storage"}}}


def confluence_comments(ctx: Ctx):
    return {"id": str(120000 + ctx.seq), "status": "current", "pageId": str(100000 + ctx.rng.randint(0, 200)),
            "version": {"number": 1, "createdAt": _iso(ctx.dt)},
            "body": {"storage": {"value": PROSE.chat(ctx), "representation": "storage"}},
            "createdAt": _iso(ctx.dt)}


def confluence_blog_posts(ctx: Ctx):
    doc = PROSE.doc(ctx)
    return {"id": str(110000 + ctx.seq), "status": "current", "title": doc["title"], "spaceId": "BLOG",
            "authorId": w.emp_for_team(ctx.rng)["notion_id"], "createdAt": _iso(ctx.dt),
            "version": {"number": 1, "createdAt": _iso(ctx.dt)},
            "body": {"storage": {"value": doc["body"], "representation": "storage"}}}


def confluence_spaces(ctx: Ctx):
    team = list(w.JIRA_PROJECTS.keys())[ctx.seq % len(w.JIRA_PROJECTS)]
    pkey, pname = w.JIRA_PROJECTS[team]
    return {"id": str(130000 + ctx.seq), "key": pkey, "name": pname, "type": "global", "status": "current",
            "authorId": "acc0", "createdAt": _iso(_created_before(ctx, 300))}


def confluence_users(ctx: Ctx):
    e = w.EMPLOYEES[ctx.seq % len(w.EMPLOYEES)]
    return {"accountId": e["jira_account"], "accountType": "atlassian", "email": e["email"],
            "publicName": e["name"], "displayName": e["name"]}


# ── FIGMA (design) ────────────────────────────────────────────────────────────────────
def figma_comments(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Design")
    return {"file_key": _hx(ctx.rng, 22), "resolved_at": None, "created_at": _iso(ctx.dt),
            "id": str(800000 + ctx.seq), "message": PROSE.figma(ctx), "user": {"handle": e["figma_handle"]},
            "order_id": str(ctx.seq)}


def figma_files(ctx: Ctx):
    init = ctx.init or w.INITIATIVES[ctx.seq % len(w.INITIATIVES)]
    name = f"{init['title'][:40]} — Designs" if ctx.pool != "noise" else ctx.rng.choice(
        ["Design System", "Icon Library", "Marketing Assets", "Onboarding Flow", "Component Kit"])
    return {"role": "editor", "name": name, "lastModified": _iso(ctx.dt), "editorType": "figma",
            "version": str(ctx.rng.randint(1000000, 9999999)), "key": _hx(ctx.rng, 22),
            "thumbnailUrl": "https://figma.com/thumb/0"}


def figma_file_versions(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Design")
    return {"created_at": _iso(ctx.dt), "description": PROSE.figma(ctx), "id": str(900000 + ctx.seq),
            "label": f"v{ctx.rng.randint(1, 20)}", "user": {"handle": e["figma_handle"]}}


def figma_components(ctx: Ctx):
    e = w.emp_for_team(ctx.rng, "Design")
    return {"file_key": _hx(ctx.rng, 22), "updated_at": _iso(ctx.dt),
            "name": ctx.rng.choice(["Recovery Ring", "Strain Bar", "Sleep Chart", "Button/Primary",
                    "Card/Metric", "Nav/Tab", "Coach Bubble"]), "description": PROSE.figma(ctx),
            "created_at": _iso(_created_before(ctx, 60)), "user": {"handle": e["figma_handle"]},
            "key": _hx(ctx.rng, 24)}


def figma_projects(ctx: Ctx):
    return {"name": ctx.rng.choice(["WHOOP App", "Design System", "Marketing", "Hardware UI", "Web"]),
            "id": str(ctx.seq)}


# ── GDRIVE (files) ────────────────────────────────────────────────────────────────────
def gdrive_files(ctx: Ctx):
    doc = PROSE.doc(ctx)
    e = w.emp_for_team(ctx.rng, (ctx.init or {}).get("team"))
    ext = ctx.rng.choice([("application/vnd.google-apps.document", ".doc"),
                          ("application/vnd.google-apps.spreadsheet", ".sheet"),
                          ("application/vnd.google-apps.presentation", ".slides"),
                          ("application/pdf", ".pdf")])
    return {"id": _hx(ctx.rng, 28), "name": f"{doc['title']}{ext[1]}", "mimeType": ext[0],
            "description": doc["body"][:120], "starred": ctx.rng.random() < 0.15, "trashed": False,
            "createdTime": _iso(_created_before(ctx, 90)), "modifiedTime": _iso(ctx.dt),
            "owners": [{"displayName": e["name"]}], "shared": True, "webViewLink": "https://docs.google.com/document/d/0"}


def gdrive_comments(ctx: Ctx):
    e = w.emp_for_team(ctx.rng)
    return {"id": _hx(ctx.rng, 20), "content": PROSE.chat(ctx), "createdTime": _iso(_created_before(ctx, 3)),
            "modifiedTime": _iso(ctx.dt), "author": {"displayName": e["name"]}, "resolved": ctx.rng.random() < 0.4}


def gdrive_revisions(ctx: Ctx):
    e = w.emp_for_team(ctx.rng)
    return {"id": str(ctx.seq), "mimeType": "application/vnd.google-apps.document", "modifiedTime": _iso(ctx.dt),
            "keepForever": False, "lastModifyingUser": {"displayName": e["name"]}}


def gdrive_permissions(ctx: Ctx):
    e = w.emp_for_team(ctx.rng)
    return {"id": _hx(ctx.rng, 16), "type": "user", "role": ctx.rng.choice(["reader", "writer", "commenter"]),
            "emailAddress": e["email"], "displayName": e["name"]}


def gdrive_changes(ctx: Ctx):
    e = w.emp_for_team(ctx.rng)
    return {"id": str(ctx.seq), "mimeType": "application/vnd.google-apps.document", "modifiedTime": _iso(ctx.dt),
            "keepForever": False, "lastModifyingUser": {"displayName": e["name"]}, "time": _iso(ctx.dt)}


# ── DATADOG (ops) ─────────────────────────────────────────────────────────────────────
def _dd_service(ctx):
    if ctx.init and ctx.init.get("sentry_projects"):
        return ctx.rng.choice(ctx.init["sentry_projects"])
    return ctx.rng.choice([p[0] for p in w.SENTRY_PROJECTS])


def datadog_logs(ctx: Ctx):
    svc = _dd_service(ctx)
    err = ctx.rng.choice((ctx.init or {}).get("errors") or w.ERROR_TYPES)
    status = ctx.rng.choice(["info", "info", "warn", "error", "error"])
    if status == "error":
        msg = f"{err} in {svc}: {PROSE.sentry_title(ctx)['title']}"
    else:
        msg = f"{svc} healthy — {ctx.rng.choice(['request completed','sync ok','deploy applied','cache warmed'])}"
    return {"id": _hx(ctx.rng, 20), "type": "log", "attributes": {
        "timestamp": _iso(ctx.dt), "status": status, "message": msg[:220], "service": svc,
        "host": f"{svc}-{ctx.rng.randint(0, 9)}", "tags": [w.snake(PROSE._kw(ctx))[:20]]}}


def datadog_events(ctx: Ctx):
    svc = _dd_service(ctx)
    title = ctx.rng.choice(["Deploy completed", "Monitor triggered", "Rollback executed",
                            "Scaling event", "Incident declared", "Alert recovered"])
    return {"id": str(500000 + ctx.seq), "type": "event", "attributes": {
        "title": f"{title} — {svc}", "text": PROSE.chat(ctx), "timestamp": _ep(ctx.dt),
        "tags": [f"service:{svc}", "env:prod"], "priority": ctx.rng.choice(["normal", "low"]),
        "source": "monitor", "alert_type": ctx.rng.choice(["info", "warning", "error", "success"]),
        "status": ctx.rng.choice(["ok", "ok", "alert"])}, "date_happened": _ep(ctx.dt)}


def datadog_incidents(ctx: Ctx):
    svc = _dd_service(ctx)
    s = PROSE.sentry_title(ctx)
    return {"id": str(700000 + ctx.seq), "type": "incidents", "attributes": {
        "title": f"[{svc}] {s['title']}"[:140], "state": ctx.rng.choice(["active", "stable", "resolved"]),
        "severity": ctx.rng.choice(["SEV-1", "SEV-2", "SEV-3", "SEV-3"]), "created": _iso(_created_before(ctx, 2)),
        "modified": _iso(ctx.dt), "customer_impact_scope": PROSE.support(ctx)["body"][:140]}}


def datadog_monitors(ctx: Ctx):
    svc = _dd_service(ctx)
    e = w.emp_for_team(ctx.rng, "SRE")
    return {"id": 600000 + ctx.seq, "name": f"{svc} error rate", "type": "metric alert",
            "query": f"avg(last_5m):sum:trace.{svc}.errors > 50", "overall_state": ctx.rng.choice(["OK", "OK", "Alert", "Warn"]),
            "created": _iso(_created_before(ctx, 200)), "modified": _iso(ctx.dt),
            "creator": {"name": e["name"], "email": e["email"]}, "tags": [f"service:{svc}"]}


def datadog_slos(ctx: Ctx):
    svc = _dd_service(ctx)
    return {"id": _hx(ctx.rng, 20), "name": f"{svc} availability", "type": "metric",
            "thresholds": [{"timeframe": "30d", "target": 99.9, "warning": 99.95}],
            "tags": [f"service:{svc}"], "created_at": _ep(_created_before(ctx, 200))}


# ── registry ─────────────────────────────────────────────────────────────────────────
BUILDERS = {
    ("amplitude", "events"): amplitude_events, ("amplitude", "users"): amplitude_users,
    ("amplitude", "event_segmentation"): amplitude_event_segmentation,
    ("mixpanel", "events"): mixpanel_events, ("mixpanel", "profiles"): mixpanel_profiles,
    ("posthog", "events"): posthog_events, ("posthog", "persons"): posthog_persons,
    ("posthog", "insights"): posthog_insights, ("posthog", "feature_flags"): posthog_feature_flags,
    ("stripe", "charges"): stripe_charges, ("stripe", "invoices"): stripe_invoices,
    ("stripe", "subscriptions"): stripe_subscriptions, ("stripe", "customers"): stripe_customers,
    ("stripe", "events"): stripe_events,
    ("sentry", "issues"): sentry_issues, ("sentry", "events"): sentry_events,
    ("sentry", "releases"): sentry_releases, ("sentry", "projects"): sentry_projects,
    ("sentry", "teams"): sentry_teams,
    ("github", "issues"): github_issues, ("github", "pull_requests"): github_pull_requests,
    ("github", "commits"): github_commits, ("github", "comments"): github_comments,
    ("github", "events"): github_events,
    ("gitlab", "issues"): gitlab_issues, ("gitlab", "merge_requests"): gitlab_merge_requests,
    ("gitlab", "commits"): gitlab_commits, ("gitlab", "pipelines"): gitlab_pipelines,
    ("gitlab", "jobs"): gitlab_jobs,
    ("jira", "issues"): jira_issues,
    ("linear", "issues"): linear_issues, ("linear", "comments"): linear_comments,
    ("linear", "cycles"): linear_cycles, ("linear", "projects"): linear_projects,
    ("linear", "users"): linear_users,
    ("zendesk", "tickets"): zendesk_tickets, ("zendesk", "ticket_metrics"): zendesk_ticket_metrics,
    ("zendesk", "users"): zendesk_users, ("zendesk", "organizations"): zendesk_organizations,
    ("intercom", "conversations"): intercom_conversations, ("intercom", "contacts"): intercom_contacts,
    ("intercom", "tickets"): intercom_tickets, ("intercom", "companies"): intercom_companies,
    ("slack", "messages"): slack_messages, ("slack", "channels"): slack_channels, ("slack", "users"): slack_users,
    ("teams", "channel_messages"): teams_channel_messages, ("teams", "chat_messages"): teams_chat_messages,
    ("teams", "channels"): teams_channels, ("teams", "users"): teams_users,
    ("notion", "pages"): notion_pages, ("notion", "blocks"): notion_blocks, ("notion", "comments"): notion_comments,
    ("notion", "databases"): notion_databases, ("notion", "users"): notion_users,
    ("confluence", "pages"): confluence_pages, ("confluence", "comments"): confluence_comments,
    ("confluence", "blog_posts"): confluence_blog_posts, ("confluence", "spaces"): confluence_spaces,
    ("confluence", "users"): confluence_users,
    ("figma", "comments"): figma_comments, ("figma", "files"): figma_files,
    ("figma", "file_versions"): figma_file_versions, ("figma", "components"): figma_components,
    ("figma", "projects"): figma_projects,
    ("gdrive", "files"): gdrive_files, ("gdrive", "comments"): gdrive_comments,
    ("gdrive", "revisions"): gdrive_revisions, ("gdrive", "permissions"): gdrive_permissions,
    ("gdrive", "changes"): gdrive_changes,
    ("datadog", "logs"): datadog_logs, ("datadog", "events"): datadog_events,
    ("datadog", "incidents"): datadog_incidents, ("datadog", "monitors"): datadog_monitors,
    ("datadog", "slos"): datadog_slos,
}
