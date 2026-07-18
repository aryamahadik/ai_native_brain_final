"""Outbound email seam — the one function to swap when wiring a real sender.

`send_email()` supports three delivery modes:
  • sends for real with Resend when RESEND_API_KEY is set, else
  • sends for real if SMTP_* env is set (stdlib smtplib — no new deps), else
  • dev-delivers: logs the message and returns delivered=False so the API can surface the
    link directly (clearly marked dev-only). This keeps the production-grade reset flow
    (single-use, hashed, time-boxed tokens; generic responses) fully testable with zero infra.

To go live: set RESEND_API_KEY + a verified AUTH_EMAIL_FROM, or SMTP_HOST / SMTP_PORT /
SMTP_USER / SMTP_PASSWORD / AUTH_EMAIL_FROM.  The sender is intentionally pluggable so a later
Firebase/ESP migration only replaces this one seam.
"""
import base64
import os
import smtplib
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

import httpx

from . import email_templates as templates

FROM_ADDR = os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local")
APP_URL = os.environ.get("AUTH_APP_URL", "http://localhost:3000")

# Brand logos are EMBEDDED in every branded (HTML) email as inline CID images — so they always render
# regardless of whether the marketing site is deployed (no external URL, no broken images). The
# templates reference them as cid:vernais-logo / cid:atmosphor-logo. Dark-ink, email-sized.
_EMAIL_ASSETS = os.path.join(os.path.dirname(__file__), "email_assets")
_LOGOS = [("vernais-logo", "vernais-logo.png"), ("atmosphor-logo", "atmosphor-logo.png")]


def _logo_bytes(fname):
    with open(os.path.join(_EMAIL_ASSETS, fname), "rb") as f:
        return f.read()


def _smtp_configured():
    return bool(os.environ.get("SMTP_HOST"))


def _resend_configured():
    return bool(os.environ.get("RESEND_API_KEY"))


def email_delivery_configured():
    """True only when this process has a real outbound delivery transport."""
    return _resend_configured() or _smtp_configured()


def delivery_mode():
    """The active transport, exposed only to authenticated/local UX—not public forgot responses."""
    if _resend_configured():
        return "resend"
    if _smtp_configured():
        return "smtp"
    return "development"


def _is_production():
    # Fail CLOSED: an instance is PRODUCTION unless it EXPLICITLY declares a dev/test environment. An
    # unset/unknown ENV is treated as production so a real deploy (that never set ENV, or set it to
    # 'staging'/'live'/NODE_ENV, etc.) can NEVER surface a reset/invite/email-change token via
    # dev_links_enabled()/dev_surface_codes() — that would be an unauthenticated account-takeover path.
    # Mirrors security/secretbox.py::_is_production(). Dev opt-in: a recognized dev ENV, or AUTH_DEV_LINKS=1.
    env = (os.environ.get("ENV") or os.environ.get("ATMOS_ENV")
           or os.environ.get("ENVIRONMENT") or "").strip().lower()
    if env in ("dev", "development", "local", "test", "testing", "ci"):
        return False
    if os.environ.get("AUTH_DEV_LINKS", "").strip().lower() in ("1", "true", "yes", "on"):
        return False   # explicit dev escape hatch for reset/verify dev links (scoped to email only)
    return True


def dev_links_enabled():
    """Whether the raw reset/confirm link may be surfaced in the API response. Allowed ONLY in
    non-production — so a prod build can never hand an attacker a token.  In development this is
    also the safe fallback when configured SMTP/Resend delivery fails, instead of trapping a local
    tester behind an inbox they cannot receive from."""
    if _is_production():
        if not email_delivery_configured():
            print("[auth.email] WARNING: production but no mail transport configured — reset/confirm "
                  "emails cannot be delivered and dev links are DISABLED. Configure RESEND_API_KEY or SMTP_*.")
        return False
    return True


def dev_surface_codes():
    """Whether to ALSO surface the dev code/link in the API response even when the transport
    ACCEPTED the message (delivered=True). A configured relay can silently SPAM-FILTER or DROP an
    email (an unauthenticated sending domain, a `localhost` link, an ESP quirk), so `delivered=True`
    only means 'the relay took it', NOT 'it reached the inbox' — which traps a LOCAL tester behind a
    code that never arrives. Opt-in via AUTH_DEV_SURFACE_CODES=1, and ALWAYS double-gated by
    dev_links_enabled() (non-prod only), so a production build never exposes a token regardless of the
    flag. Leave OFF on any non-prod instance reachable from the internet (the /forgot reset token would
    then be readable in the response). Intended for local development."""
    return dev_links_enabled() and os.environ.get(
        "AUTH_DEV_SURFACE_CODES", "").strip().lower() in ("1", "true", "yes", "on")


def _send_smtp(to_addr, subject, text, html=None, ics=None, from_addr=None):
    _from = (from_addr or FROM_ADDR).strip()
    msg = EmailMessage()
    msg["From"] = _from
    msg["To"] = to_addr
    msg["Subject"] = subject
    # RFC 5322 REQUIRES a Date header and effectively requires a Message-ID; Gmail and most spam
    # filters treat their ABSENCE as a strong spam signal. A plain-text note may slip through, but a
    # branded HTML email (verification code, password reset) with NO Date/Message-ID is filtered to
    # Spam or silently dropped even though the relay returns 250-accepted. The Message-ID domain is
    # pinned to the SENDING domain so it aligns with SPF/DKIM (a random localhost domain misaligns).
    msg["Date"] = formatdate(localtime=True)
    _dom = _from.rsplit("@", 1)[-1].strip() if "@" in _from else None
    msg["Message-ID"] = make_msgid(domain=_dom) if _dom else make_msgid()
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
        html_part = msg.get_payload()[-1]   # embed the brand logos as inline CID images on the HTML part
        for cid, fname in _LOGOS:
            try:
                html_part.add_related(_logo_bytes(fname), "image", "png", cid=f"<{cid}>")
            except Exception:
                pass
    if ics:
        raw = ics.encode("utf-8") if isinstance(ics, str) else ics
        msg.add_attachment(raw, maintype="text", subtype="calendar", filename="vernais-demo.ics")
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER")
    password = os.environ.get("SMTP_PASSWORD")
    with smtplib.SMTP(host, port, timeout=20) as s:
        s.starttls()
        if user:
            s.login(user, password or "")
        s.send_message(msg)


def _send_resend(to_addr, subject, text, html=None, ics=None, from_addr=None):
    """Send a transactional email (plain + optional branded HTML + optional .ics) through Resend's API.

    We deliberately use a tiny direct request rather than binding account recovery to a provider SDK.
    The API key stays only in the server environment; response bodies are never logged because a
    provider may reflect delivery metadata that is not useful to a client.
    """
    payload = {"from": (from_addr or FROM_ADDR).strip(), "to": [to_addr], "subject": subject, "text": text}
    attachments = []
    if html:
        payload["html"] = html
        for cid, fname in _LOGOS:   # inline brand logos (cid:) → always render, no external hosting
            try:
                attachments.append({"filename": fname, "content_id": cid,
                                    "content": base64.b64encode(_logo_bytes(fname)).decode()})
            except Exception:
                pass
    if ics:
        raw = ics.encode("utf-8") if isinstance(ics, str) else ics
        attachments.append({"filename": "vernais-demo.ics", "content": base64.b64encode(raw).decode()})
    if attachments:
        payload["attachments"] = attachments
    response = httpx.post(
        "https://api.resend.com/emails",
        headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}", "Content-Type": "application/json"},
        json=payload,
        timeout=20,
    )
    if response.status_code >= 400:
        raise RuntimeError(f"Resend returned HTTP {response.status_code}")


def send_email(to_addr, subject, text, html=None, ics=None, from_addr=None):
    """Return (delivered, dev_body). delivered=False → caller may surface dev_body. `text` is the
    plain-text body (always sent); `html` is the branded HTML alternative; `ics` an optional calendar
    invite attached to the message. `from_addr` overrides the default FROM (e.g. demo mail from
    sales@) — auth mail leaves it None → FROM_ADDR (noreply@)."""
    if _resend_configured() or _smtp_configured():
        try:
            if _resend_configured():
                _send_resend(to_addr, subject, text, html=html, ics=ics, from_addr=from_addr)
            else:
                _send_smtp(to_addr, subject, text, html=html, ics=ics, from_addr=from_addr)
            return True, None
        except Exception as e:
            # A delivery exception must not disclose recipient/token/message content in logs.
            print(f"[auth.email] {delivery_mode()} send failed: {type(e).__name__}")
            return False, text
    # dev fallback — no mailer configured. NEVER log the body: it carries a single-use
    # account-takeover token (reset/invite/email-change link). The token-bearing dev_body is
    # returned to the caller and surfaced ONLY via dev_links_enabled() in non-production.
    if _is_production():
        # Production with no mail transport: the email cannot be delivered. Log a token-free, PII-free
        # marker only — never the recipient, the link, or the body.
        print("[auth.email] no mail transport configured — email NOT delivered.")
    else:
        # Dev: token-free, recipient-free line only (no body/link); the authenticated/local UI
        # receives the single-use link directly.
        print("[auth.email] development delivery unavailable (body withheld; dev link via API response)")
    return False, text


def send_password_reset(to_addr, token):
    # SEC-026: the token lives in the URL FRAGMENT (#…), not the query string — the fragment is
    # never sent in the Referer header or written to server access logs. The frontend reads it from
    # window.location.hash. (Same rationale for invite + email-change links below.)
    link = f"{APP_URL}/#reset_token={token}"
    subject, html, text = templates.reset(link)
    return send_email(to_addr, subject, text, html=html)


def send_invitation(to_addr, token, workspace_name, inviter=None, seat_type=None):
    link = f"{APP_URL}/#invite_token={token}"   # SEC-026: token in fragment, not query string
    seat = "a chat seat (full AI access)" if seat_type == "chat" else (
        "a power seat (data access, no AI chat)" if seat_type == "power" else "a seat")
    body = (
        f"{inviter or 'A teammate'} invited you to the “{workspace_name}” workspace on Vernais with {seat}.\n\n"
        f"Accept the invitation: {link}\n\n"
        "This link expires in 7 days. If you didn't expect this, you can ignore it."
    )
    return send_email(to_addr, f"You're invited to {workspace_name} on Vernais", body)


def send_email_change(to_addr, token):
    link = f"{APP_URL}/#email_change_token={token}"   # SEC-026: token in fragment, not query string
    body = (
        "Confirm your new email address for your Vernais account.\n\n"
        f"Confirm: {link}\n\n"
        "This link expires in 1 hour. If you didn't request this, ignore it."
    )
    return send_email(to_addr, "Confirm your new Vernais email", body)


def send_email_verification(to_addr, token):
    """Verify control of the mailbox via a one-time LINK (kept for legacy callers)."""
    link = f"{APP_URL}/#verify_email_token={token}"
    subject, html, text = templates.verify(link)
    return send_email(to_addr, subject, text, html=html)


def send_email_verification_code(to_addr, code):
    """Verify control of the mailbox via a 6-digit CODE the user enters in the platform (the primary
    signup verification flow)."""
    subject, html, text = templates.verify_code(code)
    return send_email(to_addr, subject, text, html=html)


def send_demo_confirmation(to_addr, name, when_str, meeting_url=None, ics=None, from_addr=None):
    """Branded confirmation to the prospect who booked a demo, with the calendar invite attached.
    `from_addr` lets the demo mail come from sales@ (so a reply reaches sales)."""
    subject, html, text = templates.demo_user(name, when_str, meeting_url)
    return send_email(to_addr, subject, text, html=html, ics=ics, from_addr=from_addr)


def send_demo_notification(to_addr, name, email, company, when_str, message=None, from_addr=None):
    """Internal notification to the sales inbox that a demo was booked (from sales@ → sales@)."""
    subject, html, text = templates.demo_sales(name, email, company, when_str, message)
    return send_email(to_addr, subject, text, html=html, from_addr=from_addr)
