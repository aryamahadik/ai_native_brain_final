"""Custom (pasted) HTML email templates — scrubbing, variables, and the plain-text alternative.

HOW THIS DIFFERS FROM THE BRANDED PATH, AND WHY THAT CHANGES THE SECURITY MODEL
------------------------------------------------------------------------------
`auth/email_templates.broadcast()` takes plain text from an admin and ESCAPES it, because there the
input is prose and any markup in it is an attack. Here the input IS markup — that is the whole
feature — so escaping is not available, and the protection has to come from isolation instead:

  * IN THE MAIL CLIENT: not our problem to solve and not ours to get wrong. Gmail, Outlook and Apple
    Mail all strip <script> and event handlers from HTML mail; nothing we send can execute there.
  * IN THE ADMIN CONSOLE: this is the real hazard. The portal renders a preview, and the admin origin
    carries the session cookie and sets no `script-src` CSP. So the preview is rendered inside a
    sandboxed iframe with its own restrictive CSP (see the frontend) — THAT is the security boundary.
  * `scrub()` below is DEFENCE IN DEPTH AND HYGIENE, not the boundary. Regex over HTML cannot be a
    complete sanitiser, and pretending otherwise is how people end up trusting one. It removes the
    constructs that are always wrong in email (script/iframe/object/embed/base/meta-refresh, inline
    event handlers, javascript: URLs) because they raise spam scores and get mail rejected, and it
    tells the operator exactly what it removed rather than silently rewriting their design.

Everything else is preserved BYTE FOR BYTE — including Outlook's `<!--[if mso]>` conditional
comments, which every serious email template depends on and which a rewriting sanitiser destroys.
"""
import html as html_lib
import re

# ── variables an operator can use in a pasted template ───────────────────────
# Deliberately small and obvious. Every value is HTML-escaped at substitution time, so a recipient
# whose display name contains markup cannot inject anything into a template.
VARIABLES = [
    {"key": "first_name", "label": "First name", "example": "Ada"},
    {"key": "name", "label": "Full name", "example": "Ada Lovelace"},
    {"key": "email", "label": "Email address", "example": "ada@example.com"},
    {"key": "company", "label": "Company", "example": "Atmosphor"},
    {"key": "plan", "label": "Plan", "example": "growth"},
    {"key": "unsubscribe_url", "label": "Unsubscribe link", "example": "https://…/unsubscribe?u=…"},
    {"key": "year", "label": "Current year", "example": "2026"},
]
VARIABLE_KEYS = [v["key"] for v in VARIABLES]

MAX_HTML = 200_000          # hard cap on a stored template
GMAIL_CLIP = 102_000        # Gmail clips a message above ~102KB and hides the rest behind a link

_BLOCK_TAGS = ("script", "iframe", "object", "embed", "applet", "noscript")
_BLOCK_RX = {t: re.compile(rf"<\s*{t}\b[^>]*>.*?<\s*/\s*{t}\s*>|<\s*{t}\b[^>]*/?>",
                           re.I | re.S) for t in _BLOCK_TAGS}
_VOID_BAD_RX = re.compile(r"<\s*base\b[^>]*>", re.I)
_META_REFRESH_RX = re.compile(r"""<\s*meta\b[^>]*http-equiv\s*=\s*['"]?\s*refresh[^>]*>""", re.I)
# Inline event handlers: on… = "…" | '…' | bare. Bounded so a stray "on" in text is not matched.
_ON_ATTR_RX = re.compile(r"""\son[a-z]{2,20}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", re.I)
# javascript:/vbscript:/data:text-html in an href/src/action, tolerating entity + whitespace tricks.
_BAD_URL_RX = re.compile(
    r"""(\b(?:href|src|action|background|formaction)\s*=\s*)(["']?)\s*"""
    r"""((?:j\s*a\s*v\s*a|v\s*b)\s*s\s*c\s*r\s*i\s*p\s*t\s*:|data\s*:\s*text/html)""",
    re.I)
_VAR_RX = re.compile(r"\{\{\s*([a-z_]{1,32})\s*\}\}")


def scrub(raw):
    """Return (cleaned_html, removed_labels). Never raises; preserves everything it does not remove."""
    s = str(raw or "")
    removed = []

    def _sub(rx, label, text):
        out, n = rx.subn("", text)
        if n:
            removed.append(f"{label} ×{n}")
        return out

    for tag, rx in _BLOCK_RX.items():
        s = _sub(rx, f"<{tag}>", s)
    s = _sub(_VOID_BAD_RX, "<base>", s)
    s = _sub(_META_REFRESH_RX, "meta refresh", s)
    s = _sub(_ON_ATTR_RX, "inline event handler", s)

    out, n = _BAD_URL_RX.subn(r"\1\2#", s)
    if n:
        removed.append(f"script: URL ×{n}")
    s = out
    return s, removed


def used_variables(raw):
    return sorted({m.group(1) for m in _VAR_RX.finditer(str(raw or ""))})


def unknown_variables(raw):
    return [v for v in used_variables(raw) if v not in VARIABLE_KEYS]


def render(raw, ctx):
    """Substitute {{variables}} with ESCAPED values.

    Escaping is what makes a template safe to reuse across recipients: a display name of
    `"><script>…` must be inert wherever the template placed it, including inside an attribute.
    An unknown placeholder is left VERBATIM rather than blanked — a visible `{{oops}}` in a test
    send is a bug the operator can see and fix; a silent empty string is one they cannot.
    """
    def repl(m):
        key = m.group(1)
        if key not in ctx:
            return m.group(0)
        return html_lib.escape(str(ctx.get(key) or ""), quote=True)
    return _VAR_RX.sub(repl, str(raw or ""))


_UNSUB_FOOTER = (
    '<div style="padding:22px 16px;text-align:center;font:12px -apple-system,BlinkMacSystemFont,'
    "'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#8a8a90;\">"
    'You are receiving this because you have a Vernais account. '
    '<a href="{url}" style="color:#5b9bd5;">Unsubscribe</a></div>'
)


def ensure_unsubscribe(rendered_html, unsubscribe_url):
    """Guarantee an opt-out link, whatever the operator pasted.

    A commercial email without one is a CAN-SPAM violation and a fast route to a blocked sending
    domain — and it is exactly the thing an operator forgets when pasting a design from elsewhere.
    So if the rendered message does not already contain the recipient's own unsubscribe URL, a
    minimal footer is appended. This is deliberately NOT optional: the whole feature is worthless if
    it can be used to send unsubscribable mail.
    """
    if not unsubscribe_url:
        return rendered_html
    if unsubscribe_url in rendered_html:
        return rendered_html
    footer = _UNSUB_FOOTER.format(url=html_lib.escape(unsubscribe_url, quote=True))
    lowered = rendered_html.lower()
    idx = lowered.rfind("</body>")
    if idx != -1:
        return rendered_html[:idx] + footer + rendered_html[idx:]
    return rendered_html + footer


_STYLE_RX = re.compile(r"<\s*(style|script)\b[^>]*>.*?<\s*/\s*\1\s*>", re.I | re.S)
_BR_RX = re.compile(r"<\s*br\s*/?\s*>", re.I)
_BLOCK_END_RX = re.compile(r"<\s*/\s*(p|div|tr|table|h[1-6]|li|blockquote)\s*>", re.I)
_TAG_RX = re.compile(r"<[^>]+>")
_WS_RX = re.compile(r"[ \t\x0b\f\r]+")
_NL_RX = re.compile(r"\n{3,}")


def to_text(html):
    """A readable plain-text alternative derived from the HTML.

    Every message must carry one: a missing text/plain part is a well-known spam signal, and some
    clients and accessibility tools show it in preference to the HTML. Deriving it is better than
    demanding the operator write it twice and letting the two drift.
    """
    s = _STYLE_RX.sub(" ", str(html or ""))
    s = _BR_RX.sub("\n", s)
    s = _BLOCK_END_RX.sub("\n\n", s)
    s = _TAG_RX.sub("", s)
    s = html_lib.unescape(s)
    s = _WS_RX.sub(" ", s)
    s = "\n".join(ln.strip() for ln in s.split("\n"))
    return _NL_RX.sub("\n\n", s).strip()


def inspect(raw):
    """Everything the console should tell an operator about a pasted template, before they save."""
    cleaned, removed = scrub(raw)
    size = len(cleaned.encode("utf-8"))
    warnings = []
    if removed:
        warnings.append("Removed for email safety: " + ", ".join(removed)
                        + ". Mail clients strip these anyway and they hurt deliverability.")
    if size > GMAIL_CLIP:
        warnings.append(f"This template is {size // 1024}KB. Gmail clips messages above "
                        f"{GMAIL_CLIP // 1024}KB and hides the rest behind a “View entire message” link.")
    unknown = unknown_variables(cleaned)
    if unknown:
        warnings.append("Unrecognised placeholders will be sent as-is: "
                        + ", ".join("{{%s}}" % u for u in unknown))
    if "unsubscribe_url" not in used_variables(cleaned):
        warnings.append("No {{unsubscribe_url}} in the template — an unsubscribe footer will be "
                        "appended automatically so the message stays compliant.")
    return {"html": cleaned, "removed": removed, "bytes": size,
            "variables": used_variables(cleaned), "unknown_variables": unknown,
            "warnings": warnings}


def build_message(template_html, ctx, unsubscribe_url):
    """(html, text) for ONE recipient."""
    rendered = render(template_html, ctx)
    rendered = ensure_unsubscribe(rendered, unsubscribe_url)
    return rendered, to_text(rendered)
