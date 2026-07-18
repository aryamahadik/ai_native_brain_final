"""Branded transactional-email UI — themed to the VERNAIS WEBSITE (dark Vernais header · light body ·
dark Atmosphor footer + legal), the way OpenAI/Anthropic style their emails. One email-safe layout
(table markup + inline styles), hosted logo images with text fallbacks, plus per-email builders that
each return (subject, html, text). Nothing here sends — auth/email.py owns delivery.

Config (env; sensible production defaults so it 'just works' once deployed):
  EMAIL_ASSET_BASE     where the logos are served (both under /assets/brand/) — the Vernais site
  EMAIL_SITE_URL       the marketing site (footer links)
  EMAIL_COMPANY_NAME   legal entity, default 'Atmosphor, Inc.'
  EMAIL_COMPANY_ADDRESS optional postal address shown in the footer (CAN-SPAM good practice)
"""
import datetime
import os

ASSET_BASE = os.environ.get("EMAIL_ASSET_BASE", "https://vernais.com").rstrip("/")
SITE_URL = os.environ.get("EMAIL_SITE_URL", "https://vernais.com").rstrip("/")
COMPANY = os.environ.get("EMAIL_COMPANY_NAME", "Atmosphor, Inc.")
COMPANY_ADDR = os.environ.get("EMAIL_COMPANY_ADDRESS", "")

_ACCENT = "#5b9bd5"   # Vernais blue (fills)
_LINK = "#a7d0ef"     # accent on dark
_INK = "#18181b"
_MUTED = "#6b7280"


def _esc(s):
    return (str(s if s is not None else "")
            .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;"))


def layout(*, preheader, heading, paragraphs, button_label=None, button_url=None,
           after_button=None, footer_reason=""):
    """The one branded shell. `paragraphs` is a list of already-escaped-or-safe strings."""
    year = datetime.date.today().year
    body = "".join(
        f'<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:{_INK};">{p}</p>'
        for p in paragraphs
    )
    button = ""
    if button_label and button_url:
        button = (
            '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;">'
            f'<tr><td style="border-radius:8px;background:{_ACCENT};">'
            f'<a href="{_esc(button_url)}" style="display:inline-block;padding:12px 28px;'
            'font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">'
            f'{_esc(button_label)}</a></td></tr></table>'
        )
    after = (f'<p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:{_MUTED};">{after_button}</p>'
             if after_button else "")
    addr = f'<div style="margin-top:6px;">{_esc(COMPANY_ADDR)}</div>' if COMPANY_ADDR else ""
    reason = f'<div style="margin-top:12px;">{_esc(footer_reason)}</div>' if footer_reason else ""
    return f"""<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f5;-webkit-font-smoothing:antialiased;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{_esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e5e7eb;">
    <tr><td style="background:#0b0b0d;padding:22px 32px;">
      <img src="{ASSET_BASE}/assets/brand/vernais-logo.png" alt="Vernais" height="22" style="height:22px;width:auto;display:block;border:0;outline:none;">
    </td></tr>
    <tr><td style="padding:32px 32px 24px;">
      <h1 style="margin:0 0 16px;font-size:20px;font-weight:650;color:{_INK};letter-spacing:-.01em;">{_esc(heading)}</h1>
      {body}{button}{after}
    </td></tr>
    <tr><td style="background:#0b0b0d;padding:22px 32px;">
      <img src="{ASSET_BASE}/assets/brand/atmosphor-logo.png" alt="Atmosphor" height="16" style="height:16px;width:auto;display:block;border:0;outline:none;opacity:.9;margin-bottom:12px;">
      <div style="font-size:12px;line-height:1.6;color:#8a8a92;">
        Vernais is a product of {_esc(COMPANY)}.{addr}{reason}
        <div style="margin-top:12px;">
          <a href="{SITE_URL}" style="color:{_LINK};text-decoration:none;">vernais.com</a> &nbsp;&middot;&nbsp;
          <a href="{SITE_URL}/privacy" style="color:{_LINK};text-decoration:none;">Privacy</a> &nbsp;&middot;&nbsp;
          <a href="{SITE_URL}/terms" style="color:{_LINK};text-decoration:none;">Terms</a>
        </div>
      </div>
    </td></tr>
  </table>
  <div style="max-width:520px;margin:14px auto 0;font-size:11px;color:#9ca3af;text-align:center;">&copy; {year} {_esc(COMPANY)} &middot; A transactional message about your Vernais account.</div>
</td></tr>
</table>
</body></html>"""


# ── per-email builders → (subject, html, text) ───────────────────────────────
def reset(link):
    subject = "Reset your Vernais password"
    html = layout(
        preheader="Reset your Vernais password. This link expires in 1 hour.",
        heading="Reset your password",
        paragraphs=["You (or someone) requested a password reset for your Vernais account. "
                    "Click the button below to choose a new password."],
        button_label="Reset password", button_url=link,
        after_button="This link expires in 1 hour and can be used once. "
                     "If you didn&rsquo;t request this, you can safely ignore this email.",
        footer_reason="You received this because a password reset was requested for this email on Vernais.",
    )
    text = ("Reset your Vernais password\n\n"
            f"Reset your password: {link}\n\n"
            "This link expires in 1 hour and can be used once. If you didn't request this, ignore it.")
    return subject, html, text


def verify(link):
    subject = "Verify your email for Vernais"
    html = layout(
        preheader="Confirm your email to finish setting up Vernais.",
        heading="Verify your email",
        paragraphs=["Welcome to Vernais. Confirm this is your email address to secure your account."],
        button_label="Verify email", button_url=link,
        after_button="This link expires in 1 hour. If you didn&rsquo;t create a Vernais account, ignore this email.",
        footer_reason="You received this because this email was used to create a Vernais account.",
    )
    text = ("Verify your email for Vernais\n\n"
            f"Verify email: {link}\n\n"
            "This link expires in 1 hour. If you didn't create this account, ignore it.")
    return subject, html, text


def demo_user(name, when_str, meeting_url=None):
    subject = "Your Vernais demo is booked"
    where = (f'You&rsquo;ll meet here: <a href="{_esc(meeting_url)}" style="color:{_ACCENT};">{_esc(meeting_url)}</a>.'
             if meeting_url else "We&rsquo;ll send the meeting link before the call.")
    html = layout(
        preheader=f"Your Vernais demo is confirmed for {when_str}.",
        heading="Your demo is booked",
        paragraphs=[
            f"Hi {_esc(name)}, thanks for your interest in Vernais.",
            f"Your demo is confirmed for <b>{_esc(when_str)}</b>. A calendar invite is attached &mdash; "
            "add it to your calendar so you don&rsquo;t miss it.",
            where,
        ],
        button_label=("Join the demo" if meeting_url else None),
        button_url=(meeting_url if meeting_url else None),
        after_button="Need to reschedule? Just reply to this email.",
        footer_reason="You received this because you booked a demo at vernais.com.",
    )
    text = (f"Hi {name}, your Vernais demo is confirmed for {when_str}.\n"
            + (f"Meeting link: {meeting_url}\n" if meeting_url else "We'll send the meeting link before the call.\n")
            + "A calendar invite is attached. Reply to this email to reschedule.")
    return subject, html, text


def demo_sales(name, email, company, when_str, message=None):
    subject = f"New demo request: {company or name}"
    rows = [
        f"<b>Name:</b> {_esc(name)}",
        f"<b>Email:</b> {_esc(email)}",
        f"<b>Company:</b> {_esc(company)}",
        f"<b>Requested time:</b> {_esc(when_str)}",
    ]
    if message:
        rows.append(f"<b>Message:</b> {_esc(message)}")
    html = layout(
        preheader=f"New Vernais demo request from {company or name}.",
        heading="New demo request",
        paragraphs=["A new demo was booked from the Vernais website:"] + rows,
        footer_reason="Internal notification &mdash; a prospect booked a demo.",
    )
    text = (f"New demo request\n\nName: {name}\nEmail: {email}\nCompany: {company}\n"
            f"Requested time: {when_str}\n" + (f"Message: {message}\n" if message else ""))
    return subject, html, text
