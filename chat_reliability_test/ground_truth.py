#!/usr/bin/env python3
"""
GROUND TRUTH builder for the chat-reliability test.

Read-only. Hits ArcadeDB (atmos_kg) directly, parses structured_fields itself,
and prints/writes EXACT, independent numbers about the chosen test query:

    "why are checkouts failing?"  (the checkout / promo-code PromoValidationError funnel)

This is the source of truth we hold the chat answers against. It does NOT use any
brain/ code — it counts from the raw signal_clean rows so it is an INDEPENDENT check,
not a mirror of the system's own classifier.
"""
import json, base64, urllib.request, collections, re, os

URL = "http://localhost:2480/api/v1/command/atmos_kg"
AUTH = "Basic " + base64.b64encode(b"root:playwithdata").decode()


def q(sql):
    body = json.dumps({"language": "sql", "command": sql}).encode()
    req = urllib.request.Request(URL, data=body,
                                 headers={"Content-Type": "application/json", "Authorization": AUTH})
    return json.loads(urllib.request.urlopen(req).read().decode()).get("result", [])


def rows_for(integration, limit=400):
    return q(f"SELECT integration, stream, normalized_text, structured_fields "
             f"FROM signal_clean WHERE integration='{integration}' LIMIT {limit}")


def sf(r):
    try:
        return json.loads(r.get("structured_fields") or "{}")
    except Exception:
        return {}


OUT = {}
report = []
def p(s=""):
    report.append(str(s))


p("=" * 78)
p("GROUND TRUTH — query: 'why are checkouts failing?'  (checkout/promo funnel)")
p("=" * 78)

# ---- A. overview ----
nc = {r["node_type"]: r["c"] for r in q("SELECT node_type, count(*) as c FROM kg_nodes GROUP BY node_type")}
sig = {r["integration"]: r["c"] for r in q("SELECT integration, count(*) as c FROM signal_clean GROUP BY integration")}
OUT["node_counts"] = nc
OUT["signals_by_integration"] = sig
p(f"\n[A] KG node counts: {nc}")
p(f"    total signals: {sum(sig.values())}  across {len(sig)} integrations")

# ---- B. checkout/promo topics ----
topics = q("SELECT label, member_count FROM kg_nodes WHERE node_type='topic' ORDER BY member_count DESC LIMIT 104")
ck = [t for t in topics if re.search(r"checkout|promo|discount|cart|conversion|declined", t["label"], re.I)]
OUT["checkout_topics"] = ck
p(f"\n[B] Checkout/promo-related TOPICS ({len(ck)} of {len(topics)}):")
for t in ck:
    p(f"      {t['member_count']:>4}  {t['label']}")

# ---- C. MIXPANEL event distribution (parsed) ----
mx = rows_for("mixpanel")
mx_ev = collections.Counter()
mx_ev_ver = collections.Counter()   # (event, version)
for r in mx:
    f = sf(r)
    ev = f.get("event") or "?"
    ver = (f.get("properties") or {}).get("checkout_version") or "?"
    mx_ev[ev] += 1
    mx_ev_ver[(ev, ver)] += 1
OUT["mixpanel_events"] = dict(mx_ev)
OUT["mixpanel_event_version"] = {f"{e} | {v}": c for (e, v), c in mx_ev_ver.items()}
p(f"\n[C] MIXPANEL events stream rows={len(mx)}  event-name distribution:")
for ev, c in mx_ev.most_common():
    p(f"      {c:>4}  {ev}")
p("    Mixpanel 'Checkout Failed' by checkout_version:")
for (ev, ver), c in sorted(mx_ev_ver.items()):
    if ev == "Checkout Failed":
        p(f"      {c:>4}  {ver}")

# ---- D. STRIPE charges status + version (parsed) ----
st = rows_for("stripe")
st_stream = collections.Counter(r.get("stream") for r in st)
st_status = collections.Counter()
st_status_ver = collections.Counter()
for r in st:
    if r.get("stream") != "charges":
        continue
    f = sf(r)
    status = f.get("status") or "?"
    ver = (f.get("metadata") or {}).get("checkout_version") or "?"
    st_status[status] += 1
    st_status_ver[(status, ver)] += 1
OUT["stripe_streams"] = dict(st_stream)
OUT["stripe_charge_status"] = dict(st_status)
p(f"\n[D] STRIPE streams: {dict(st_stream)}")
p(f"    STRIPE charges status distribution (n={sum(st_status.values())}):")
for s, c in st_status.most_common():
    p(f"      {c:>4}  {s}")
p("    STRIPE charges by (status, checkout_version):")
for (s, v), c in sorted(st_status_ver.items()):
    p(f"      {c:>4}  {s:<12} {v}")

# ---- E. AMPLITUDE + POSTHOG event distribution ----
for integ in ("amplitude", "posthog"):
    rs = rows_for(integ)
    evc = collections.Counter()
    for r in rs:
        f = sf(r)
        ev = f.get("event_type") or f.get("event") or f.get("name") or r.get("stream") or "?"
        evc[ev] += 1
    OUT[f"{integ}_events"] = dict(evc)
    p(f"\n[E] {integ.upper()} rows={len(rs)} event distribution (top 12):")
    for ev, c in evc.most_common(12):
        p(f"      {c:>4}  {ev}")

# ---- F. global footprint of key error/version terms ----
terms = {
    "PromoValidationError": "PromoValidationError",
    "promo (any)": "promo",
    "discount code": "discount",
    "checkout": "checkout",
    "v2.2.1V (failing build)": "v2.2.1V",
    "v2.2.1 (any)": "v2.2.1",
    "v2.2.0 (prior build)": "v2.2.0",
}
OUT["term_footprint"] = {}
p("\n[F] Global term footprint (signals whose text/fields contain the term), per integration:")
for label, term in terms.items():
    rs = q("SELECT integration, count(*) as c FROM signal_clean "
           f"WHERE structured_fields LIKE '%{term}%' OR normalized_text LIKE '%{term}%' "
           "GROUP BY integration ORDER BY c DESC")
    byi = {r["integration"]: r["c"] for r in rs}
    tot = sum(byi.values())
    OUT["term_footprint"][label] = {"total": tot, "by_integration": byi}
    p(f"    {label:<26} total={tot:<4} {byi}")

# ---- G. entities tied to the incident ----
ents = q("SELECT label, entity_type, source_count FROM kg_nodes WHERE node_type='entity' "
         "AND (label LIKE '%promo%' OR label LIKE '%Promo%' OR label LIKE '%checkout%' "
         "OR label LIKE '%Checkout%' OR label LIKE '%2.2.1%' OR label LIKE '%discount%' "
         "OR label LIKE '%Discount%' OR label LIKE '%SAVE%') ORDER BY source_count DESC LIMIT 40")
OUT["incident_entities"] = ents
p(f"\n[G] Incident ENTITIES (promo/checkout/version/discount), top {len(ents)}:")
for e in ents:
    p(f"      sc={e.get('source_count'):>3}  [{e.get('entity_type')}]  {e.get('label')}")

# ---- H. transparent success/failure tally for the funnel (MY rule, stated) ----
# Funnel failure = mixpanel 'Checkout Failed' + stripe charges status=='failed'.
# Funnel success = mixpanel 'Purchase' + stripe charges status=='succeeded'.
mx_fail = mx_ev.get("Checkout Failed", 0)
mx_purch = mx_ev.get("Purchase", 0)
mx_cart = mx_ev.get("Add to Cart", 0)
st_succ = st_status.get("succeeded", 0)
st_fail = st_status.get("failed", 0)
v221_fail = sum(c for (ev, ver), c in mx_ev_ver.items() if ev == "Checkout Failed" and ver.startswith("v2.2.1"))
OUT["funnel_tally"] = {
    "mixpanel_checkout_failed": mx_fail, "mixpanel_purchase": mx_purch,
    "mixpanel_add_to_cart": mx_cart, "stripe_succeeded": st_succ, "stripe_failed": st_fail,
    "mixpanel_checkout_failed_on_v2.2.1x": v221_fail,
}
p("\n[H] Transparent funnel tally (rule stated above — independent of system classifier):")
p(f"      mixpanel Checkout Failed : {mx_fail}   (of which v2.2.1x: {v221_fail})")
p(f"      mixpanel Purchase        : {mx_purch}")
p(f"      mixpanel Add to Cart     : {mx_cart}")
p(f"      stripe succeeded charges : {st_succ}")
p(f"      stripe failed charges    : {st_fail}")

text = "\n".join(report)
print(text)
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "ground_truth.json"), "w") as fh:
    json.dump(OUT, fh, indent=2)
with open(os.path.join(here, "ground_truth_raw.txt"), "w") as fh:
    fh.write(text)
print("\n[written ground_truth.json + ground_truth_raw.txt]")
