"""Public brand-asset endpoint — the logos an email can link to over HTTPS.

WHY THIS EXISTS (a real delivery failure, not a nicety)
------------------------------------------------------
Emails embedded their logos as inline CID attachments. The MIME we build is correct — verified:
multipart/alternative > [text/plain, multipart/related > [text/html, image/png <vernais-logo>, …]] —
and that renders fine over SMTP. But it depends on the TRANSPORT preserving the inline relationship,
and Resend's JSON attachment API (which production uses) does not reliably surface `content_id` as an
inline part: the images arrive as ordinary attachments and every `cid:` reference in the HTML resolves
to nothing. The delivered mail showed broken-image icons where the logos should be.

Linking over HTTPS removes the transport from the question entirely — the same URL works through
Resend, SMTP, or anything we move to later.

THE TRADE, STATED PLAINLY: remote images are blocked by default in Outlook desktop and for unknown
senders in Gmail, so some recipients see the alt text until they choose to load images. That is the
normal behaviour for essentially all marketing email, and it is strictly better than an image that
can never load. Every <img> that uses these carries styled alt text for exactly that case.

`logo_src()` keeps CID as the fallback when no public base URL is configured (local development),
so a dev machine with no reachable hostname still renders logos over SMTP.
"""
import os
import re

from fastapi import APIRouter
from fastapi.responses import FileResponse, JSONResponse

router = APIRouter()

_ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "email_assets")
# A CLOSED allowlist, not a directory listing: this route is public and unauthenticated, so the
# filename must never be able to select a file we did not intend (path traversal, key material,
# anything else that lands in this directory later).
_ALLOWED = {
    "vernais-logo.png", "vernais-logo-dark.png", "vernais-logo-plate.png",
    "vernais-mark-dark.png",
    "atmosphor-logo.png", "atmosphor-logo-dark.png", "atmosphor-logo-plate.png",
}
_SAFE = re.compile(r"^[a-z0-9._-]{1,64}$")


def public_base():
    """The origin an emailed image URL should point at, or None if none is usable.

    `EMAIL_SITE_URL` is the marketing host and is already set in both .env and the production
    template; Caddy proxies `vernais.com/api/*` to this backend, so the URL resolves in production
    with no extra configuration. A localhost/127.0.0.1 base is treated as UNUSABLE — it is reachable
    from the dev machine but not from anyone's inbox, and silently emitting it is how you ship an
    email whose images can never load.
    """
    for var in ("EMAIL_PUBLIC_BASE", "EMAIL_SITE_URL", "AUTH_APP_URL"):
        base = (os.environ.get(var) or "").strip().rstrip("/")
        if not base or not base.startswith(("http://", "https://")):
            continue
        host = base.split("//", 1)[-1].split("/")[0].split(":")[0].lower()
        if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local"):
            continue
        return base
    return None


# Prefer the STATIC path. `vernais_website/public/assets/brand/` is copied into `dist/` by the Vite
# build and served directly by Caddy — so the image needs no backend, is cached at the edge, and
# survives a backend restart mid-campaign. `/api/brand/` below is a redundant backstop for anyone
# who deploys the API without the site.
STATIC_PATH = "/assets/brand"


def logo_url(filename):
    base = public_base()
    return f"{base}{STATIC_PATH}/{filename}" if base else None


def logo_src(cid_name, filename):
    """The `src` an email template should use: an absolute HTTPS URL when one is reachable, else the
    inline `cid:` reference. Callers do not need to know which — only that it will resolve."""
    return logo_url(filename) or f"cid:{cid_name}"


@router.get("/api/brand/{filename}")
def brand_asset(filename: str):
    """Serve a brand image. Public and unauthenticated by design — it is referenced from inside
    delivered email, where there is no session, and it exposes nothing but a logo."""
    name = (filename or "").strip().lower()
    if not _SAFE.match(name) or name not in _ALLOWED:
        return JSONResponse({"detail": "Unknown asset."}, status_code=404)
    path = os.path.join(_ASSETS, name)
    if not os.path.isfile(path):
        return JSONResponse({"detail": "Unknown asset."}, status_code=404)
    return FileResponse(
        path, media_type="image/png",
        headers={
            # Brand art changes rarely and is fetched once per opened email; let every layer cache it.
            "Cache-Control": "public, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
            "Access-Control-Allow-Origin": "*",
        },
    )


def register(app):
    app.include_router(router)
