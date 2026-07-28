"""Branded transactional-email UI — themed to the VERNAIS WEBSITE (dark Vernais header · light body ·
dark Atmosphor footer + legal), the way OpenAI/Anthropic style their emails. One email-safe layout
(table markup + inline styles), inline CID logo images with text fallbacks, plus per-email builders
that each return (subject, html, text). Nothing here sends — auth/email.py owns delivery.

Both logos are WHITE ink and sit on the DARK ground, never on the white card — see the long comment
inside layout() for the dark-mode reason. Changing either of those reintroduces an invisible logo.

Config (env; sensible production defaults so it 'just works' once deployed):
  EMAIL_ASSET_BASE     UNUSED — kept only for backward compatibility. The logos are embedded as
                       inline CID attachments (see auth/email.py), never fetched over HTTP, so
                       they render with no marketing site deployed and no remote-image blocking.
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
_LINK = "#a7d0ef"     # accent on dark — the footer link colour (the footer lives on the dark ground)
_INK = "#18181b"
_MUTED = "#6b7280"            # muted ink INSIDE the white card
# SOLID HEX, deliberately not rgba(): Outlook's Word engine cannot parse rgba() and DROPS the
# declaration, leaving the footer at its inherited dark colour on the dark ground — black on
# black. This is the flattened equivalent of 58% white over #0e0e12 (6.9:1, WCAG AA).
_MUTED_DARK = "#9a9a9b"       # muted ink ON the dark ground (the footer)
_GROUND = "#0e0e12"           # the brand dark ground — declared, and never lightened by a mail client


def _esc(s):
    return (str(s if s is not None else "")
            .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;"))


def paragraphs_from_text(text):
    """Turn UNTRUSTED, human-authored plain text into `paragraphs` entries, SAFELY.

    `layout(paragraphs=…)` injects its strings as RAW HTML (it has to — the transactional builders
    below pass `<b>`/`<a>` of their own). Any body that did not come from this module must therefore
    be escaped HERE, or an author's `<` breaks the mail and markup reaches every recipient's inbox.
    Blank lines separate paragraphs; single newlines become <br>.
    """
    out = []
    for block in str(text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n\n"):
        block = block.strip()
        if block:
            out.append("<br>".join(_esc(ln) for ln in block.split("\n")))
    return out


def layout(*, preheader, heading, paragraphs, button_label=None, button_url=None,
           after_button=None, footer_reason="", code=None, footer_note=None,
           unsubscribe_url=None):
    """The one branded shell. `paragraphs` is a list of already-escaped-or-safe strings — run any
    human-authored text through `paragraphs_from_text()` first. `code` (if set) renders a big, spaced
    OTP block (for the email-verification code). `footer_note` overrides the default transactional
    sign-off (a broadcast is NOT transactional, so it must say something else). `unsubscribe_url`
    adds the opt-out link commercial mail is required to carry.
    """
    year = datetime.date.today().year
    body = "".join(
        f'<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:{_INK};">{p}</p>'
        for p in paragraphs
    )
    code_block = ""
    if code:
        code_block = (
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;">'
            '<tr><td align="center" style="padding:18px 12px;background:#f4f5f7;border-radius:12px;'
            f"font-family:'SF Mono',ui-monospace,Menlo,Consolas,monospace;font-size:34px;font-weight:700;"
            f'letter-spacing:.26em;color:{_INK};">{_esc(code)}</td></tr></table>'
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
    unsub = ""
    if unsubscribe_url:
        unsub = (f' &nbsp;&middot;&nbsp; <a href="{_esc(unsubscribe_url)}" '
                 f'style="color:{_LINK};text-decoration:underline;">Unsubscribe</a>')
    note = _esc(footer_note) if footer_note else "A transactional message about your Vernais account."

    # WHY THE LOGOS SIT ON THE DARK GROUND AND NOT INSIDE THE WHITE CARD
    # -----------------------------------------------------------------
    # A mail client's dark mode recolours CSS-DECLARED colours but CANNOT recolour the pixels of a
    # raster image. Gmail's app dark mode (which ignores <meta name="color-scheme">) darkens a
    # `background:#ffffff` surface while leaving an <img> untouched — so a dark-ink logo on a
    # transparent background, placed on a white card, becomes dark-on-dark and disappears. That was
    # a real, measured bug: contrast fell to 1.10:1 (Vernais) and 1.01:1 (Atmosphor) — invisible.
    # The fix is to stop depending on a background the client is allowed to repaint: WHITE ink on the
    # DECLARED DARK ground. Clients darken light surfaces; they do not lighten dark ones, so this
    # reads correctly in light mode AND dark mode with no media query and no client hack. (It is also
    # the design this module's own docstring has always described.) The assets in email_assets/ are
    # therefore WHITE-ink — do not swap them back to the dark-ink masters.
    # Each <img> also declares color:#ffffff so that when images are BLOCKED the alt text is still
    # legible on the dark ground; without it the alt text inherits dark ink and the bug returns one
    # layer down.
    # HTTPS when a public origin is configured, `cid:` otherwise — see auth/brand.py for why the
    # inline-only approach broke in production.
    from .brand import logo_src
    v_src = logo_src("vernais-logo", "vernais-logo.png")
    a_src = logo_src("atmosphor-logo", "atmosphor-logo.png")
    return f"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
</head>
<body style="margin:0;padding:0;background:{_GROUND};-webkit-font-smoothing:antialiased;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{_esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{_GROUND}" style="background:{_GROUND};background-image:radial-gradient(ellipse 78% 55% at 50% -8%,rgba(91,155,213,.20),transparent 68%);">
<tr><td align="center" style="padding:44px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:512px;">
    <!-- Vernais wordmark ON THE DARK GROUND (white ink) — no client can orphan it -->
    <tr><td style="padding:0 2px 18px;">
      <img src="{v_src}" alt="Vernais" height="24" style="height:24px;width:auto;display:block;border:0;outline:none;color:#ffffff;font-size:17px;font-weight:600;line-height:24px;">
    </td></tr>
    <!-- the white card carries the MESSAGE only -->
    <tr><td style="background:#ffffff;border-radius:18px;box-shadow:0 24px 64px -20px rgba(0,0,0,.55);padding:32px 36px 30px;">
      <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;font-weight:660;color:{_INK};letter-spacing:-.02em;">{_esc(heading)}</h1>
      {body}{code_block}{button}{after}
    </td></tr>
    <!-- Atmosphor endorsement + legal, also on the dark ground -->
    <tr><td style="padding:26px 4px 0;">
      <img src="{a_src}" alt="Atmosphor" height="14" style="height:14px;width:auto;display:block;border:0;outline:none;opacity:.75;margin-bottom:12px;color:#ffffff;font-size:12px;line-height:14px;">
      <div style="font-size:12px;line-height:1.6;color:{_MUTED_DARK};">
        Vernais is a product of {_esc(COMPANY)}.{addr}{reason}
        <div style="margin-top:12px;">
          <a href="{SITE_URL}" style="color:{_LINK};text-decoration:none;">vernais.com</a> &nbsp;&middot;&nbsp;
          <a href="{SITE_URL}/privacy" style="color:{_LINK};text-decoration:none;">Privacy</a> &nbsp;&middot;&nbsp;
          <a href="{SITE_URL}/terms" style="color:{_LINK};text-decoration:none;">Terms</a>{unsub}
        </div>
      </div>
    </td></tr>
  </table>
  <div style="max-width:512px;margin:18px auto 0;font-size:11px;color:#8f8f95;text-align:center;">&copy; {year} {_esc(COMPANY)} &middot; {note}</div>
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


def verify_code(code):
    subject = "Your Vernais verification code"
    html = layout(
        preheader=f"Your Vernais verification code is {code}. It expires in 15 minutes.",
        heading="Verify your email",
        paragraphs=["Welcome to Vernais. Enter this code to verify your email address:"],
        code=code,
        after_button="This code expires in 15 minutes. If you didn&rsquo;t create a Vernais account, ignore this email.",
        footer_reason="You received this because this email was used to create a Vernais account.",
    )
    text = (f"Your Vernais verification code: {code}\n\n"
            "Enter it in Vernais to verify your email address. This code expires in 15 minutes.\n"
            "If you didn't create this account, ignore this email.")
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


def broadcast(subject, heading, body_text, *, button_label=None, button_url=None,
              unsubscribe_url=None, greeting=None, footer_reason=None):
    """An admin-composed message to a segment of the platform → (subject, html, text).

    THE ONE SECURITY-CRITICAL DIFFERENCE from every other builder here: `body_text` is authored by a
    human in the admin console, not by this module, so it is UNTRUSTED. `layout(paragraphs=…)`
    injects its strings as raw HTML, so the body is escaped through `paragraphs_from_text()` before
    it ever reaches the layout. Nothing else on this path escapes it.

    It also overrides the layout's default sign-off: a broadcast is NOT "a transactional message
    about your Vernais account", and saying so on a commercial send is both untrue and a CAN-SPAM
    problem. `unsubscribe_url` renders the opt-out link in the footer.
    """
    paras = paragraphs_from_text(body_text)
    if greeting:
        paras.insert(0, _esc(greeting))
    if not paras:
        paras = [_esc("")]
    # The preheader is the grey line mail clients show after the subject. Derive it from the real
    # body so it never contradicts the message; escaped because it lands in the HTML.
    flat = " ".join(str(body_text or "").split())
    html = layout(
        preheader=(flat[:140] or subject),
        heading=heading or subject,
        paragraphs=paras,
        button_label=button_label, button_url=button_url,
        footer_reason=(footer_reason or "You received this because you have a Vernais account."),
        footer_note="A message from the Vernais team.",
        unsubscribe_url=unsubscribe_url,
    )
    # The greeting belongs in BOTH alternatives. It was HTML-only, so a plain-text client (or any
    # client that prefers text/plain) got an abruptly impersonal version of the same message.
    lines = [heading or subject, ""]
    if greeting:
        lines += [str(greeting), ""]
    lines += [str(body_text or "").strip()]
    if button_label and button_url:
        lines += ["", f"{button_label}: {button_url}"]
    if unsubscribe_url:
        lines += ["", f"Unsubscribe: {unsubscribe_url}"]
    return subject, html, "\n".join(lines).strip()
