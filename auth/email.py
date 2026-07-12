"""Outbound email seam — the one function to swap when wiring a real sender.

There is no SMTP/ESP configured in this project. `send_email()` therefore:
  • sends for real if SMTP_* env is set (stdlib smtplib — no new deps), else
  • dev-delivers: logs the message and returns delivered=False so the API can surface the
    link directly (clearly marked dev-only). This keeps the production-grade reset flow
    (single-use, hashed, time-boxed tokens; generic responses) fully testable with zero infra.

To go live: set SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / AUTH_EMAIL_FROM (or drop a
Resend/SendGrid call in `_send_smtp`).
"""
import os
import smtplib
from email.message import EmailMessage

FROM_ADDR = os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local")
APP_URL = os.environ.get("AUTH_APP_URL", "http://localhost:3000")


def _smtp_configured():
    return bool(os.environ.get("SMTP_HOST"))


def _is_production():
    # Fail closed: treat the instance as production if EITHER canonical env var says so. ATMOS_ENV is
    # the project-wide production flag (enforced for the ArcadeDB password); ENV is the legacy one. A
    # cloud deploy that sets only ATMOS_ENV must NOT be able to hand out dev reset/invite/email-change
    # tokens in the API response (that would be an unauthenticated account-takeover path).
    return (os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")
            or os.environ.get("ENV", "").strip().lower() in ("production", "prod"))


def dev_links_enabled():
    """Whether the raw reset/confirm link may be surfaced in the API response. Allowed ONLY in
    non-production with no mailer configured — so a prod build can never hand an attacker a token."""
    if _is_production():
        if not _smtp_configured():
            print("[auth.email] WARNING: production but no SMTP configured — reset/confirm "
                  "emails cannot be delivered and dev links are DISABLED. Configure SMTP_*.")
        return False
    return not _smtp_configured()


def _send_smtp(to_addr, subject, body):
    msg = EmailMessage()
    msg["From"] = FROM_ADDR
    msg["To"] = to_addr
    msg["Subject"] = subject
    msg.set_content(body)
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER")
    password = os.environ.get("SMTP_PASSWORD")
    with smtplib.SMTP(host, port, timeout=20) as s:
        s.starttls()
        if user:
            s.login(user, password or "")
        s.send_message(msg)


def send_email(to_addr, subject, body):
    """Return (delivered, dev_body). delivered=False → caller may surface dev_body."""
    if _smtp_configured():
        try:
            _send_smtp(to_addr, subject, body)
            return True, None
        except Exception as e:
            print(f"[auth.email] SMTP send failed: {e}")
            return False, body
    # dev fallback — no mailer configured. NEVER log the body: it carries a single-use
    # account-takeover token (reset/invite/email-change link). The token-bearing dev_body is
    # returned to the caller and surfaced ONLY via dev_links_enabled() in non-production.
    if _is_production():
        # Production with no SMTP: the email cannot be delivered. Log a token-free, PII-free
        # marker only — never the recipient, the link, or the body.
        print(f"[auth.email] no SMTP configured — email NOT delivered (subject={subject!r}).")
    else:
        # Dev: token-free line only (no body/link); the link is available via the API response.
        print(f"[auth.email] (dev, no SMTP) to={to_addr} subject={subject!r} "
              "(body withheld; dev link via API response)")
    return False, body


def send_password_reset(to_addr, token):
    # SEC-026: the token lives in the URL FRAGMENT (#…), not the query string — the fragment is
    # never sent in the Referer header or written to server access logs. The frontend reads it from
    # window.location.hash. (Same rationale for invite + email-change links below.)
    link = f"{APP_URL}/#reset_token={token}"
    body = (
        "You (or someone) requested a password reset for your Atmos account.\n\n"
        f"Reset your password: {link}\n\n"
        "This link expires in 1 hour and can be used once. If you didn't request this, ignore it."
    )
    return send_email(to_addr, "Reset your Atmos password", body)


def send_invitation(to_addr, token, workspace_name, inviter=None, seat_type=None):
    link = f"{APP_URL}/#invite_token={token}"   # SEC-026: token in fragment, not query string
    seat = "a chat seat (full AI access)" if seat_type == "chat" else (
        "a power seat (data access, no AI chat)" if seat_type == "power" else "a seat")
    body = (
        f"{inviter or 'A teammate'} invited you to the “{workspace_name}” workspace on Atmos with {seat}.\n\n"
        f"Accept the invitation: {link}\n\n"
        "This link expires in 7 days. If you didn't expect this, you can ignore it."
    )
    return send_email(to_addr, f"You're invited to {workspace_name} on Atmos", body)


def send_email_change(to_addr, token):
    link = f"{APP_URL}/#email_change_token={token}"   # SEC-026: token in fragment, not query string
    body = (
        "Confirm your new email address for your Atmos account.\n\n"
        f"Confirm: {link}\n\n"
        "This link expires in 1 hour. If you didn't request this, ignore it."
    )
    return send_email(to_addr, "Confirm your new Atmos email", body)


def send_email_verification(to_addr, token):
    """Verify control of the mailbox before its first plan may establish a company account."""
    link = f"{APP_URL}/#verify_email_token={token}"
    body = (
        "Verify your work email before purchasing the first Atmos plan for your company domain.\n\n"
        f"Verify email: {link}\n\n"
        "This link expires in 1 hour and can be used once. If you did not create this account, ignore it."
    )
    return send_email(to_addr, "Verify your Atmos work email", body)
