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
import re
import smtplib
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

import httpx

from . import email_templates as templates

FROM_ADDR = os.environ.get("AUTH_EMAIL_FROM", "no-reply@atmos.local")
APP_URL = os.environ.get("AUTH_APP_URL", "http://localhost:3000")

# Brand logos are EMBEDDED as inline CID images rather than linked over HTTP — so they render with
# no marketing site deployed, survive remote-image blocking (on by default in Outlook and for
# unknown senders in Gmail), and cannot break when a URL moves. Nothing here depends on hosting.
#
# Do not rename these files: the attach loop keys on the exact filenames and swallows errors, so a
# rename yields a broken image with no log line.
_EMAIL_ASSETS = os.path.join(os.path.dirname(__file__), "email_assets")

# THE CATALOG OF INLINE BRAND IMAGES, in BOTH inks.
#
# A logo is only legible against the right background, and the two are exact opposites: the
# white-ink pair reads on the dark ground the branded layout uses (measured 19.3:1 there, 1.0:1 on
# white); the `-dark` pair reads on the white/light card a custom template usually has (17-19:1 on
# #ffffff). A custom template that referenced the wrong one would ship an invisible logo — the exact
# bug the branded layout already had — so both are offered and the author picks by background.
_LOGO_CATALOG = [
    ("vernais-logo",       "vernais-logo.png",       "Vernais lockup, WHITE ink — for dark backgrounds"),
    ("vernais-logo-dark",  "vernais-logo-dark.png",  "Vernais lockup, DARK ink — for white/light backgrounds"),
    ("vernais-mark-dark",  "vernais-mark-dark.png",  "Vernais mark only, DARK ink — square, for light backgrounds"),
    ("atmosphor-logo",     "atmosphor-logo.png",     "Atmosphor logo, WHITE ink — for dark backgrounds"),
    ("atmosphor-logo-dark", "atmosphor-logo-dark.png", "Atmosphor logo, DARK ink — for white/light backgrounds"),
    # PLATED: dark ink on an OPAQUE light background baked into the PNG. A transparent logo depends
    # on whatever the client paints behind it, and a dark-mode client that repaints a light card
    # turns dark ink invisible — the same failure the branded layout had, mirrored. An opaque plate
    # travels with the image, so the logo survives any repaint. Use these on a LIGHT design.
    ("vernais-logo-plate",  "vernais-logo-plate.png",  "Vernais lockup on a WHITE plate — survives dark-mode repainting"),
    ("atmosphor-logo-plate", "atmosphor-logo-plate.png", "Atmosphor logo on a LIGHT-GREY plate — survives dark-mode repainting"),
]
# Back-compat alias: the branded layout still references these two by name.
_LOGOS = [(c, f) for c, f, _d in _LOGO_CATALOG]


def logo_catalog():
    """The `cid:` names a template author may reference, for the admin console to list."""
    return [{"cid": c, "description": d} for c, _f, d in _LOGO_CATALOG]


def _logos_for(html):
    """Only the logos this message actually references.

    Attaching the whole catalog to every email would add ~40KB to every password reset, and a
    custom template that uses none of them would still carry all five. Mail clients also list
    unreferenced inline parts as attachments in some readers, so an unused logo is visible clutter,
    not just weight.
    """
    doc = html or ""
    # BOUNDARY-AWARE, not a substring test: `cid:vernais-logo` is a prefix of
    # `cid:vernais-logo-dark`, so a plain `in` check attaches the white lockup to every template
    # that asked only for the dark one — silently shipping the extra image it was meant to avoid.
    return [(c, f) for c, f, _d in _LOGO_CATALOG
            if re.search(rf"cid:{re.escape(c)}(?![0-9a-zA-Z_-])", doc)]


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


class MailError(RuntimeError):
    """A delivery failure that carries enough structure to decide whether a RETRY is sensible.

    The old code raised a bare RuntimeError whose only detail was inside the message string, so a
    caller could not tell 'rate limited, try again in a second' from 'this address is invalid, never
    retry'. A mass send has to make exactly that distinction, and regexing an error message to make
    it is how retry loops start hammering a provider over a permanent failure.
    """

    def __init__(self, message, *, status_code=None):
        super().__init__(message)
        self.status_code = status_code

    @property
    def retryable(self):
        # 429 = rate limited, 5xx = provider-side. A 4xx that is not 429 is the caller's fault
        # (bad address, unverified domain) and will fail identically forever. None = transport/
        # network exception with no HTTP status — worth one more try.
        if self.status_code is None:
            return True
        return self.status_code == 429 or self.status_code >= 500


def _build_message(to_addr, subject, text, html=None, ics=None, from_addr=None, headers=None):
    """Build the RFC-5322 message shared by the one-shot sender and the campaign mailer."""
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
    for _hk, _hv in (headers or {}).items():
        # Guard the header VALUE: a CR/LF here would split the message and forge further headers.
        # Values are ours today, but this is the one place that would make that untrue.
        if _hv and "\n" not in str(_hv) and "\r" not in str(_hv):
            msg[_hk] = str(_hv)
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
        html_part = msg.get_payload()[-1]   # embed the brand logos as inline CID images on the HTML part
        for cid, fname in _logos_for(html):
            try:
                html_part.add_related(_logo_bytes(fname), "image", "png", cid=f"<{cid}>")
            except Exception:
                pass
    if ics:
        raw = ics.encode("utf-8") if isinstance(ics, str) else ics
        msg.add_attachment(raw, maintype="text", subtype="calendar", filename="vernais-demo.ics")
    return msg


def _smtp_connect():
    """One authenticated SMTP session. Callers own closing it."""
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER")
    password = os.environ.get("SMTP_PASSWORD")
    s = smtplib.SMTP(host, port, timeout=20)
    s.starttls()
    if user:
        s.login(user, password or "")
    return s


def _send_smtp(to_addr, subject, text, html=None, ics=None, from_addr=None, headers=None):
    msg = _build_message(to_addr, subject, text, html=html, ics=ics, from_addr=from_addr,
                         headers=headers)
    with _smtp_connect() as s:
        s.send_message(msg)


def _send_resend(to_addr, subject, text, html=None, ics=None, from_addr=None, headers=None):
    """Send a transactional email (plain + optional branded HTML + optional .ics) through Resend's API.

    We deliberately use a tiny direct request rather than binding account recovery to a provider SDK.
    The API key stays only in the server environment; response bodies are never logged because a
    provider may reflect delivery metadata that is not useful to a client.
    """
    payload = {"from": (from_addr or FROM_ADDR).strip(), "to": [to_addr], "subject": subject, "text": text}
    if headers:
        payload["headers"] = {k: str(v) for k, v in headers.items()
                              if v and "\n" not in str(v) and "\r" not in str(v)}
    attachments = []
    if html:
        payload["html"] = html
        for cid, fname in _logos_for(html):   # inline brand logos (cid:) → always render, no hosting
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
        # Structured, not just a string: a campaign has to tell 429/5xx (retry) from 4xx (never).
        raise MailError(f"Resend returned HTTP {response.status_code}",
                        status_code=response.status_code)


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


# ── campaign delivery ────────────────────────────────────────────────────────
class Mailer:
    """A reusable outbound session for ONE campaign. Use as a context manager.

    WHY THIS EXISTS AND `send_email` DOES NOT SUFFICE. `send_email` is a one-shot: on the SMTP
    transport it opens a fresh TCP connection, negotiates STARTTLS and re-authenticates for EVERY
    message. That is the correct shape for a password reset and a bad one for a thousand-recipient
    campaign — it multiplies handshake latency by the recipient count and looks like a connection
    flood to the relay. This holds ONE authenticated session open and reuses it, reconnecting once if
    the server drops it mid-run (relays routinely cap messages per connection).

    `send()` NEVER raises — it returns (delivered, error) so a fan-out can record a per-recipient
    outcome and keep going. It deliberately does NOT fall back to another transport: `send_email`'s
    ladder is a preference, not a failover, and silently switching mid-campaign would split one send
    across two sending identities.

    Resend is stateless HTTP, so there is nothing to pool; it goes straight through `_send_resend`.
    Note that Resend's /emails/batch endpoint is NOT used: it does not support attachments, and our
    brand logos are CID attachments — a batch send would ship a branded email with broken images.
    """

    def __init__(self):
        self.mode = delivery_mode()
        self._smtp = None
        self._sent_on_conn = 0

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()

    def close(self):
        if self._smtp is not None:
            try:
                self._smtp.quit()
            except Exception:                                          # noqa: BLE001
                pass
            self._smtp = None

    def _smtp_send(self, msg):
        if self._smtp is None:
            self._smtp = _smtp_connect()
            self._sent_on_conn = 0
        try:
            self._smtp.send_message(msg)
        except (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError, OSError):
            # The relay closed a long-lived connection. Reconnect ONCE and retry; a second failure
            # is a real fault and propagates to the caller as a per-recipient error.
            self.close()
            self._smtp = _smtp_connect()
            self._sent_on_conn = 0
            self._smtp.send_message(msg)
        self._sent_on_conn += 1

    def send(self, to_addr, subject, text, html=None, from_addr=None, headers=None):
        """Deliver one message. Returns (delivered: bool, error: str|None). Never raises."""
        if self.mode == "development":
            # No transport configured. Report it per-recipient rather than counting a send that
            # never happened — a campaign that reports 100% success while sending nothing is worse
            # than one that fails loudly.
            return False, "no mail transport configured"
        try:
            if self.mode == "resend":
                _send_resend(to_addr, subject, text, html=html, from_addr=from_addr,
                             headers=headers)
            else:
                self._smtp_send(_build_message(to_addr, subject, text, html=html,
                                               from_addr=from_addr, headers=headers))
            return True, None
        except MailError as e:
            return False, f"http_{e.status_code}"
        except smtplib.SMTPResponseException as e:
            # Keep the SMTP reply CODE, not just the exception name. Without it every SMTP failure
            # looks alike and the retry loop treats a permanent rejection ("550 mailbox does not
            # exist") exactly like a temporary one, burning the full attempt budget and its backoff
            # on an address that can never accept mail. 4xx is transient, 5xx is permanent.
            return False, f"smtp_{getattr(e, 'smtp_code', 0) or 0}"
        except Exception as e:                                         # noqa: BLE001
            # Never echo the provider's body/message: it can reflect the recipient address and the
            # submitted statement. The TYPE is enough to act on and safe to store.
            return False, type(e).__name__

    @staticmethod
    def is_retryable(error):
        """Whether a `send()` error string is worth another attempt.

        The default for an UNRECOGNISED error is True — a transport hiccup we cannot classify
        deserves one more try — but the two families we can read (HTTP status, SMTP reply code) are
        classified properly so a permanent rejection fails once instead of three times.
        """
        if not error:
            return False
        for prefix, transient in (("http_", lambda c: c == 429 or c >= 500),
                                  ("smtp_", lambda c: 400 <= c < 500)):
            if error.startswith(prefix):
                try:
                    return transient(int(error[len(prefix):]))
                except ValueError:
                    return True
        if error in ("no mail transport configured",
                     # A malformed address or a message we could not even build will fail the same
                     # way forever; retrying is pure delay.
                     "SMTPRecipientsRefused", "SMTPSenderRefused", "SMTPNotSupportedError",
                     "UnicodeEncodeError", "ValueError"):
            return False
        return True


def send_broadcast(to_addr, subject, heading, body_text, *, button_label=None, button_url=None,
                   unsubscribe_url=None, greeting=None, from_addr=None, mailer=None,
                   html_override=None, text_override=None):
    """One admin-composed campaign email.

    Two shapes, one send path:
      * the BRANDED composer — `body_text` is untrusted prose and the template escapes it;
      * a CUSTOM pasted template — the caller has already rendered `html_override` for THIS
        recipient (variables substituted and escaped, unsubscribe guaranteed) in admin/email_html.
        Rendering happens there, per recipient, because the substituted values differ per person.

    Pass `mailer` (a live `Mailer`) from a fan-out so the SMTP session is reused; without one this
    falls back to the ordinary one-shot `send_email` and behaves exactly like every other send here.
    """
    if html_override:
        subj, html = subject, html_override
        # A text/plain part is not optional — its absence is a well-known spam signal. The caller
        # derives one from the rendered HTML; these are only backstops.
        text = text_override or body_text or subject
    else:
        subj, html, text = templates.broadcast(
            subject, heading, body_text, button_label=button_label, button_url=button_url,
            unsubscribe_url=unsubscribe_url, greeting=greeting)
    # RFC 2369 + RFC 8058. Gmail and Outlook surface a native "Unsubscribe" control when these are
    # present, and they weight their absence against a bulk sender's reputation. List-Unsubscribe-Post
    # is what makes it ONE-CLICK, and it is only honest to send it because our opt-out endpoint
    # performs the write on POST (a GET-only endpoint would be silently unsubscribed by link
    # scanners, which is why it is built that way).
    # `Precedence: bulk` tells autoresponders and vacation replies not to answer, which keeps a
    # campaign from generating a burst of auto-replies that look like engagement noise. Both are
    # standard on legitimate bulk mail and their ABSENCE is itself mildly suspicious.
    headers = {"Precedence": "bulk", "Auto-Submitted": "auto-generated"}
    if unsubscribe_url:
        headers["List-Unsubscribe"] = f"<{unsubscribe_url}>"
        headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
    if mailer is not None:
        return mailer.send(to_addr, subj, text, html=html, from_addr=from_addr, headers=headers)
    delivered, _dev = send_email(to_addr, subj, text, html=html, from_addr=from_addr)
    return delivered, (None if delivered else "send_failed")
