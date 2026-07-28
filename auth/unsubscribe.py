"""Email opt-out — the suppression half of the broadcast feature.

WHY IT IS SIGNED RATHER THAN A DB TOKEN
---------------------------------------
An unsubscribe link goes into every commercial email, so it is minted thousands of times and used
rarely. A stored single-use token would mean a row per recipient per campaign that almost always
becomes garbage. Instead the link carries the user id plus an HMAC over it, keyed by the server
secret. That makes it unforgeable (you cannot opt out someone else's account by editing the URL, and
you cannot enumerate ids), stateless, and permanently valid — which is what an unsubscribe link must
be: it is often clicked long after the campaign is over, and a link that expires is a link that
traps someone in a list they asked to leave.

WHY GET DOES NOT UNSUBSCRIBE
----------------------------
Corporate mail security (Outlook Safe Links, Barracuda, Proofpoint) PREFETCHES every URL in an
email. If GET performed the opt-out, those scanners would silently unsubscribe recipients who never
clicked anything — and the damage is invisible, because the user never sees the page. So GET renders
a confirmation page and the POST does the write. The same POST endpoint satisfies RFC 8058
one-click unsubscribe (`List-Unsubscribe-Post`), which mailbox providers prefer.
"""
import base64
import hashlib
import hmac
import html as html_lib
import os

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse

from . import db, store as auth_store

router = APIRouter()

APP_URL = os.environ.get("AUTH_APP_URL", "http://localhost:3000").rstrip("/")
SITE_URL = os.environ.get("EMAIL_SITE_URL", "https://vernais.com").rstrip("/")
# The public base the link points at. In production the API and the site share a host behind the
# reverse proxy; locally this falls back to the API origin.
PUBLIC_BASE = (os.environ.get("EMAIL_PUBLIC_BASE") or os.environ.get("WEBHOOK_PUBLIC_BASE")
               or "http://127.0.0.1:8000").rstrip("/")


_FALLBACK_KEY_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                  ".unsubscribe_key")


def _key():
    """The HMAC key. Reuses the platform secret so there is one thing to rotate, not two.

    The fallback must be SECRET, not merely stable. An earlier version ended with a literal
    `"vernais-unsub"`, which is in the source tree — anyone reading it could mint a valid opt-out
    token for any user id and suppress a competitor's, or every, account's mail. The signature is
    the ONLY thing standing between a URL and someone else's email preferences, so a publicly
    known key is the same as no signature at all.

    So: platform secret if available, else `ATMOS_SECRET_KEY`, else a random key generated once and
    persisted beside the other local key material (mode 0600). Stability matters because an
    unsubscribe link is clicked long after it was mailed — a key that changed per restart would
    silently invalidate every link already in someone's inbox.
    """
    try:
        from security import secretbox
        k = secretbox._load_key()
        if k:
            return k
    except Exception:                                                  # noqa: BLE001
        pass
    raw = (os.environ.get("ATMOS_SECRET_KEY") or "").strip()
    if raw:
        return hashlib.sha256(raw.encode("utf-8")).digest()
    try:
        if os.path.exists(_FALLBACK_KEY_FILE):
            with open(_FALLBACK_KEY_FILE, "rb") as fh:
                stored = fh.read().strip()
            if len(stored) >= 32:
                return hashlib.sha256(stored).digest()
        generated = base64.urlsafe_b64encode(os.urandom(32))
        with open(_FALLBACK_KEY_FILE, "wb") as fh:
            fh.write(generated)
        try:
            os.chmod(_FALLBACK_KEY_FILE, 0o600)
        except Exception:                                              # noqa: BLE001
            pass
        print("[unsubscribe] no platform secret found — generated a local signing key at "
              f"{_FALLBACK_KEY_FILE}. Set ATMOS_SECRET_KEY in production.")
        return hashlib.sha256(generated).digest()
    except Exception:                                                  # noqa: BLE001
        # Last resort: process-lifetime only. Links stop working after a restart, which is a
        # visible, fixable annoyance — unlike a forgeable signature, which is silent.
        print("[unsubscribe] WARNING: could not persist a signing key; unsubscribe links will not "
              "survive a restart. Set ATMOS_SECRET_KEY.")
        return _EPHEMERAL_KEY


_EPHEMERAL_KEY = hashlib.sha256(os.urandom(32)).digest()


def _b64(raw):
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _unb64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def make_token(user_id):
    uid = str(user_id or "")
    sig = hmac.new(_key(), uid.encode("utf-8"), hashlib.sha256).digest()[:16]
    return f"{_b64(uid.encode())}.{_b64(sig)}"


def verify_token(token):
    """Return the user id, or None. Constant-time compare — a timing oracle on an unsubscribe
    signature is still a signature oracle."""
    try:
        head, sig = str(token or "").split(".", 1)
        uid = _unb64(head).decode("utf-8")
        want = hmac.new(_key(), uid.encode("utf-8"), hashlib.sha256).digest()[:16]
        if hmac.compare_digest(_unb64(sig), want):
            return uid
    except Exception:                                                  # noqa: BLE001
        return None
    return None


def link_for(user_id):
    return f"{PUBLIC_BASE}/api/email/unsubscribe?u={make_token(user_id)}"


def set_opt_out(user_id, opted_out):
    """Schemaless write on `users`, exactly like the admin status fields."""
    db.ac("UPDATE users SET email_opt_out=:v WHERE id=:id",
          {"v": bool(opted_out), "id": user_id})
    return True


def _esc(s):
    """HTML-escape, including quotes, for both text nodes and attribute values.

    EVERY interpolation in `_page` goes through this. It is not defensive tidiness: the account
    email is rendered on this page, and `auth.security.valid_email` only forbids `@` and whitespace
    — so `<img/src=x/onerror=…>@evil.example` is an accepted address that this page would otherwise
    execute. The page is unauthenticated, served as text/html, and the only CSP the server sets is
    `frame-ancestors 'none'` (no script-src), on an origin that carries the session cookie.
    """
    return html_lib.escape(str(s if s is not None else ""), quote=True)


def _page(title, message, *, token=None, done=False):
    """`title` and `message` are escaped here. Callers pass PLAIN TEXT, never markup — if a caller
    ever needs emphasis, add a dedicated parameter rather than letting raw HTML through."""
    title, message = _esc(title), _esc(message)
    action = ""
    if token and not done:
        action = (
            f'<form method="post" action="/api/email/unsubscribe">'
            f'<input type="hidden" name="u" value="{_esc(token)}">'
            f'<button type="submit" class="btn">Unsubscribe me</button></form>'
            f'<p class="muted">You will still receive essential account email — '
            f'password resets, security notices, and billing.</p>'
        )
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<style>
 body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
   background:#0e0e12;color:#e9e9ee;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;}}
 .card{{max-width:440px;padding:36px;background:#fff;color:#18181b;border-radius:18px;
   box-shadow:0 24px 64px -20px rgba(0,0,0,.55);}}
 h1{{margin:0 0 10px;font-size:20px;letter-spacing:-.02em;}}
 .btn{{margin-top:18px;padding:11px 22px;font:600 14px inherit;color:#fff;background:#5b9bd5;
   border:0;border-radius:8px;cursor:pointer;}}
 .muted{{color:#6b7280;font-size:12.5px;}}
 a{{color:#5b9bd5;}}
</style></head><body><div class="card">
<h1>{title}</h1><p>{message}</p>{action}
<p class="muted" style="margin-top:22px">&mdash; <a href="{_esc(SITE_URL)}">Vernais</a></p>
</div></body></html>"""


@router.get("/api/email/unsubscribe")
def unsubscribe_page(request: Request):
    token = request.query_params.get("u") or ""
    uid = verify_token(token)
    if not uid:
        return HTMLResponse(_page("Link not recognised",
                                  "This unsubscribe link is invalid or incomplete. "
                                  "If you copied it by hand, try clicking it from the email instead."),
                            status_code=400)
    u = auth_store.get_user_by_id(uid) or {}
    if u.get("email_opt_out"):
        return HTMLResponse(_page("You're already unsubscribed",
                                  "You will not receive any more announcement or product emails.",
                                  done=True))
    who = u.get("email") or "this address"
    # PLAIN TEXT — `_page` escapes it. The account email is attacker-chosen at signup and this page
    # is public, so it must never be treated as markup.
    return HTMLResponse(_page("Unsubscribe from Vernais email",
                              f"Stop sending announcement and product email to {who}?",
                              token=token))


@router.post("/api/email/unsubscribe")
async def unsubscribe_submit(request: Request):
    """The write. Accepts a form post (the confirmation page) OR RFC 8058 one-click."""
    token = request.query_params.get("u") or ""
    if not token:
        try:
            form = await request.form()
            token = form.get("u") or ""
        except Exception:                                              # noqa: BLE001
            token = ""
    if not token:
        try:
            token = ((await request.json()) or {}).get("u") or ""
        except Exception:                                              # noqa: BLE001
            token = ""
    uid = verify_token(token)
    if not uid:
        return JSONResponse({"detail": "Invalid unsubscribe link."}, status_code=400)
    set_opt_out(uid, True)
    if "text/html" in (request.headers.get("accept") or ""):
        return HTMLResponse(_page("You're unsubscribed",
                                  "You will not receive any more announcement or product emails. "
                                  "Essential account email (password resets, security, billing) still applies.",
                                  done=True))
    return JSONResponse({"ok": True})


def register(app):
    app.include_router(router)
