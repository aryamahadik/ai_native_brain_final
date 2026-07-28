"""Pre-send deliverability checks — the things that put OUR mail in spam, that we control.

SCOPE, HONESTLY STATED. Spam placement has three layers and this file only covers one:

  1. DNS AUTHENTICATION (SPF / DKIM / DMARC) — not checked here. It is configured once, at the
     registrar, and a per-send DNS lookup would add latency to every page load for an answer that
     changes about twice a year. Check it with `python3 -m admin.deliverability` (below), which does
     query DNS, or at mxtoolbox.
  2. MESSAGE CONTENT — what this file checks. Missing postal address, no plain-text part, no
     unsubscribe, image-only bodies, gibberish subjects. Each is a documented filter signal and each
     is fixable in the console before hitting send.
  3. SENDER REPUTATION — volume, complaint rate, engagement, domain age. Not knowable from here; the
     only honest advice is to warm up gradually and mail people who asked for it.

The console shows these as a checklist rather than blocking the send: an operator who understands
the trade-off should still be able to mail their own team from a domain with no postal address on
file. The one exception is a transport that cannot deliver at all, which the send route already
refuses outright.
"""
import os
import re

# A body that is mostly markup and images with almost no words is the classic "image-only email"
# that filters score heavily against — there is nothing for them to read but a picture.
MIN_WORDS = 12
_TAG = re.compile(r"<[^>]+>")
_IMG = re.compile(r"<img\b", re.I)


def _words(html_or_text):
    return len([w for w in _TAG.sub(" ", html_or_text or "").split() if len(w) > 1])


def check(*, subject="", body="", html="", from_address="", has_unsubscribe=True):
    """Return a list of {level, title, detail}. `level` ∈ blocker | warn | ok."""
    from auth import email as auth_email
    out = []

    def add(level, title, detail):
        out.append({"level": level, "title": title, "detail": detail})

    # ── transport ──
    mode = auth_email.delivery_mode()
    if mode == "development":
        add("blocker", "No mail transport configured",
            "Nothing can be delivered. Set RESEND_API_KEY or the SMTP_* settings.")
    else:
        add("ok", f"Sending via {mode}", "A real transport is configured.")

    # ── CAN-SPAM: the postal address ──
    # This is the single most common self-inflicted spam signal in this codebase: the footer renders
    # the address only `if COMPANY_ADDR`, and it has been empty in both .env files since day one. A
    # commercial email without a physical address violates CAN-SPAM and filters check for it.
    if not (os.environ.get("EMAIL_COMPANY_ADDRESS") or "").strip():
        add("blocker", "No physical postal address",
            "EMAIL_COMPANY_ADDRESS is empty, so the footer omits it. CAN-SPAM requires a postal "
            "address on commercial email and spam filters check for one. Set it in your .env.")
    else:
        add("ok", "Postal address present", "The footer carries a physical address.")

    # ── one-click unsubscribe ──
    if has_unsubscribe:
        add("ok", "One-click unsubscribe",
            "List-Unsubscribe and List-Unsubscribe-Post are sent, which Gmail and Yahoo require "
            "from bulk senders.")
    else:
        add("blocker", "No unsubscribe mechanism",
            "Gmail and Yahoo require one-click unsubscribe on bulk mail.")

    # ── the From identity ──
    local = (from_address or "").split("@")[0].lower()
    if local in ("noreply", "no-reply", "donotreply", "do-not-reply"):
        add("warn", "Sending from a no-reply address",
            "no-reply addresses correlate with lower engagement and worse placement. Prefer a "
            "mailbox someone actually reads, like team@ or founders@.")

    # ── content ──
    subj = (subject or "").strip()
    if not subj:
        add("blocker", "Empty subject", "A missing subject is treated as spam almost everywhere.")
    else:
        if len(subj) > 78:
            add("warn", "Long subject line",
                f"{len(subj)} characters — most clients truncate around 60-78.")
        if subj == subj.upper() and len(subj) > 6:
            add("warn", "Subject is ALL CAPS", "A strong spam signal. Use sentence case.")
        if subj.count("!") > 1 or "$$$" in subj or "!!!" in subj:
            add("warn", "Subject uses spam punctuation", "Repeated ! or $ scores badly.")

    text_words = _words(html or body)
    if text_words < MIN_WORDS:
        add("warn", "Very little text",
            f"About {text_words} words. Short or image-only messages score badly — filters need "
            "something to read. Test sends with placeholder text often land in spam for this alone.")

    if html and _IMG.search(html) and text_words < 40:
        add("warn", "Mostly images",
            "An image-heavy body with little text is the classic image-only email filters "
            "penalise. Keep a real text-to-image balance.")

    # ── link/From domain alignment ──
    from_domain = (from_address or "").split("@")[-1].strip().lower().strip(">")
    links = set(re.findall(r'href="https?://([^/"?#]+)', html or "", re.I))
    links = {l.lower() for l in links if l}
    external = {l for l in links
                if from_domain and not (l == from_domain or l.endswith("." + from_domain))}
    # The brand/unsubscribe links live on the product domain, which differs from the sending domain
    # here by design (vernais.com vs atmosphor.com). Worth surfacing once, not screaming about.
    if external:
        add("warn", "Links point to a different domain than the sender",
            f"Sending from {from_domain} but linking to {', '.join(sorted(external)[:3])}. "
            "Filters compare the two; it is fine if both are yours and both are authenticated, "
            "but a mismatch adds risk with a cold domain.")

    return out


def summary(checks):
    return {"blockers": sum(1 for c in checks if c["level"] == "blocker"),
            "warnings": sum(1 for c in checks if c["level"] == "warn"),
            "checks": checks}


# ── DNS audit (run manually; not on the request path) ────────────────────────
def dns_report(domain):
    """SPF / DKIM / DMARC for a sending domain. Requires `dig`; returns findings, never raises."""
    import subprocess

    def txt(name):
        try:
            r = subprocess.run(["dig", "+short", "TXT", name], capture_output=True,
                               text=True, timeout=8)
            return [l.strip('"') for l in r.stdout.splitlines() if l.strip()]
        except Exception:                                                  # noqa: BLE001
            return []

    out = []
    spf = [t for t in txt(domain) if t.lower().startswith("v=spf1")]
    out.append(("SPF", spf[0] if spf else "MISSING — add one, or every send is unauthenticated"))
    dmarc = [t for t in txt(f"_dmarc.{domain}") if t.lower().startswith("v=dmarc1")]
    if not dmarc:
        out.append(("DMARC", "MISSING — Gmail and Yahoo require it from bulk senders"))
    else:
        rec = dmarc[0]
        note = rec
        if "p=none" in rec.replace(" ", ""):
            note += "   ← monitoring only; move to p=quarantine once reports look clean"
        if "rua=" not in rec:
            note += "   ← no rua= address, so you receive no reports and are flying blind"
        out.append(("DMARC", note))
    for sel in ("google", "resend", "s1", "s2", "k1", "selector1"):
        v = txt(f"{sel}._domainkey.{domain}")
        if v:
            out.append((f"DKIM/{sel}", (v[0][:60] + "…") if v[0] else "present"))
    return out


if __name__ == "__main__":
    import sys
    dom = sys.argv[1] if len(sys.argv) > 1 else \
        (os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local").split("@")[-1])
    print(f"DNS deliverability for {dom}\n" + "-" * 60)
    for k, v in dns_report(dom):
        print(f"  {k:12} {v}")
